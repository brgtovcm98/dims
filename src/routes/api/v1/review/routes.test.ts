import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';
import { auditLog, note } from '#lib/server/db/schema.js';
import { create as createDeck } from '#lib/server/service/decks/index.js';
import { add, markPendingDelete } from '#lib/server/service/notes/index.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { POST as postApprove } from './notes/[id]/approve/+server.js';
import { POST as postReject } from './notes/[id]/reject/+server.js';
import { POST as postConfirm } from './notes/[id]/confirm-delete/+server.js';
import { POST as postCancel } from './notes/[id]/cancel-delete/+server.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;
const ctx = {
  db: null as unknown as TestDatabase['db'],
  now: NOW,
  actor: 'ui' as const,
  deviceId: 'device-a'
};

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  state.db = current.db;
  ctx.db = current.db;
  createDeck(ctx, { id: 'deck-1', name: 'Deck' });
});

afterEach(() => {
  state.db = null;
  current.cleanup();
});

function event(
  id: string,
  locals: App.Locals = { sessionId: 's', deviceId: 'device-a', deviceRevoked: false }
) {
  return {
    locals,
    params: { id },
    url: new URL(`http://localhost/api/v1/review/notes/${id}/action`)
  } as unknown as Parameters<typeof postApprove>[0];
}

async function seed(id: string, status: 'draft' | 'pending_delete'): Promise<void> {
  await add(ctx, [
    {
      id,
      deckId: 'deck-1',
      notetype: 'basic',
      fields: { front: `front-${id}`, back: `back-${id}` },
      status
    }
  ]);
}

describe('AI review API handlers (E 2절)', () => {
  it('requires session and rejects revoked devices', async () => {
    expect((await postApprove(event('x', {}))).status).toBe(401);
    expect(
      (await postApprove(event('x', { deviceId: 'device-a', deviceRevoked: true }))).status
    ).toBe(403);
  });

  it('approves and cancels drafts, rejects drafts, and confirms pending_delete with audit', async () => {
    await seed('draft-approve', 'draft');
    const approve = await postApprove(event('draft-approve'));
    expect(approve.status).toBe(200);
    expect(await approve.json()).toEqual({
      id: 'draft-approve',
      status: 'active',
      deleted_at: null
    });
    expect(current.db.select().from(note).where(eq(note.id, 'draft-approve')).get()?.status).toBe(
      'active'
    );

    await seed('draft-reject', 'draft');
    const reject = await postReject(
      event('draft-reject') as unknown as Parameters<typeof postReject>[0]
    );
    expect(reject.status).toBe(200);
    const rejectBody = (await reject.json()) as { id: string; status: string; deleted_at: number };
    expect(rejectBody).toMatchObject({ id: 'draft-reject', status: 'draft' });
    expect(typeof rejectBody.deleted_at).toBe('number');
    expect(current.db.select().from(note).where(eq(note.id, 'draft-reject')).get()?.deletedAt).toBe(
      rejectBody.deleted_at
    );

    await seed('pending-cancel', 'pending_delete');
    const cancel = await postCancel(
      event('pending-cancel') as unknown as Parameters<typeof postCancel>[0]
    );
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toEqual({
      id: 'pending-cancel',
      status: 'active',
      deleted_at: null
    });

    await seed('pending-confirm', 'pending_delete');
    const confirm = await postConfirm(
      event('pending-confirm') as unknown as Parameters<typeof postConfirm>[0]
    );
    expect(confirm.status).toBe(200);
    const confirmBody = (await confirm.json()) as {
      id: string;
      status: string;
      deleted_at: number;
    };
    expect(confirmBody).toMatchObject({ id: 'pending-confirm', status: 'pending_delete' });
    expect(typeof confirmBody.deleted_at).toBe('number');
    const audits = current.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'note_delete_confirmed',
      targetIds: ['pending-confirm']
    });

    const conflict = await postApprove(event('pending-cancel'));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({
      error: { code: 'conflict', details: expect.objectContaining({ reason: 'not_draft' }) }
    });
  });

  it('marks pending_delete notes through the MCP path before API confirmation', async () => {
    await add(ctx, [
      {
        id: 'mcp-note',
        deckId: 'deck-1',
        notetype: 'basic',
        fields: { front: 'f', back: 'b' }
      }
    ]);
    markPendingDelete(ctx, ['mcp-note']);
    expect(current.db.select().from(note).where(eq(note.id, 'mcp-note')).get()?.status).toBe(
      'pending_delete'
    );
  });
});
