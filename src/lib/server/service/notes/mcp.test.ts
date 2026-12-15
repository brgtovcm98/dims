import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { apiToken, auditLog, card, media, note, noteTag, settings } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { getQueue } from '../study/queue.js';
import { configureSettings } from '../study/testing.js';
import { pushNoteType } from '../sync/testing.js';
import { addFromMcp, getDetail, markPendingDelete, update } from './index.js';

const NOW = 1_700_000_100_000;
const CUSTOM: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'body' }],
      back: [{ field_id: 'meaning', style: 'body' }]
    }
  ],
  css: ''
};

let current: TestDatabase;
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  configureSettings(current.db);
  current.db
    .insert(apiToken)
    .values({
      id: 'token-1',
      name: 'MCP token',
      tokenHash: 'hash-token-1',
      scopes: ['read', 'write'],
      createdAt: NOW,
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null
    })
    .run();
  ctx = { db: current.db, now: NOW, actor: 'mcp', tokenId: 'token-1' };
  createDeck(
    { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' },
    { id: 'deck-1', name: 'Deck' }
  );
});

afterEach(() => {
  current.cleanup();
});

function queues(): string[] {
  return getQueue(
    { db: current.db, now: NOW, deviceId: 'device-a', deviceSeq: 1 },
    { deckId: 'deck-1' }
  ).cardIds;
}

describe('MCP add_notes flow (E 3절)', () => {
  it('stores notes as draft by default with source=mcp, keeps them out of the study queue and audits without content', async () => {
    const result = await addFromMcp(
      ctx,
      {
        notes: [
          {
            deck_id: 'deck-1',
            notetype: 'basic',
            fields: { front: 'secret-front-content', back: 'secret-back-content' },
            tags: [' Vocab ']
          }
        ],
        activate: false
      },
      'req-1'
    );
    expect(result.errors).toEqual([]);
    expect(result.status).toBe('draft');
    expect(result.added).toHaveLength(1);
    expect(queues()).toEqual([]);

    const row = current.db.select().from(note).where(eq(note.id, result.added[0]!.note_id)).get()!;
    expect(row).toMatchObject({
      status: 'draft',
      source: 'mcp',
      sourceRef: 'req-1'
    });
    expect(current.db.select().from(card).where(eq(card.noteId, row.id)).all()).toHaveLength(1);
    expect(current.db.select().from(noteTag).where(eq(noteTag.noteId, row.id)).all()).toHaveLength(
      1
    );

    const audits = current.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'mcp',
      tokenId: 'token-1',
      action: 'mcp_add_notes',
      targetIds: [row.id]
    });
    const auditText = JSON.stringify(audits);
    expect(auditText).not.toContain('secret-front-content');
    expect(auditText).not.toContain('secret-back-content');
  });

  it('activates when requested or when mcp_notes_as_draft is off', async () => {
    const activated = await addFromMcp(ctx, {
      notes: [{ deck_id: 'deck-1', notetype: 'basic', fields: { front: 'a', back: 'b' } }],
      activate: true
    });
    expect(activated.status).toBe('active');
    expect(queues()).toHaveLength(1);

    current.db
      .update(settings)
      .set({ mcpNotesAsDraft: false })
      .where(eq(settings.id, 'singleton'))
      .run();
    const automatic = await addFromMcp(ctx, {
      notes: [{ deck_id: 'deck-1', notetype: 'basic', fields: { front: 'c', back: 'd' } }],
      activate: false
    });
    expect(automatic.status).toBe('active');
    expect(queues()).toHaveLength(2);
  });

  it('rejects stale current versions, invalid media and bad fields without saving anything', async () => {
    expect(
      (
        await pushNoteType(current, {
          id: 'custom',
          name: 'Custom',
          versionId: 'custom@v1',
          definition: CUSTOM,
          createdAt: NOW,
          updatedAt: NOW,
          now: ctx.now
        })
      ).status
    ).toBe('applied');
    expect(
      (
        await pushNoteType(current, {
          id: 'custom',
          name: 'Custom',
          versionId: 'custom@v2',
          definition: CUSTOM,
          createdAt: NOW + 1,
          updatedAt: NOW + 1,
          now: ctx.now
        })
      ).status
    ).toBe('applied');

    const stale = await addFromMcp(ctx, {
      notes: [
        {
          deck_id: 'deck-1',
          notetype: 'custom',
          version_id: 'custom@v1',
          fields: { word: 'w', meaning: 'm' }
        },
        {
          deck_id: 'deck-1',
          notetype: 'basic',
          fields: { front: 'ok', back: 'ok' }
        }
      ],
      activate: false
    });
    expect(stale.added).toEqual([]);
    expect(stale.errors[0]).toMatchObject({
      index: 0,
      code: 'conflict',
      details: expect.objectContaining({
        reason: 'schema_changed',
        current_version_id: 'custom@v2'
      })
    });
    expect(current.db.select().from(note).all()).toHaveLength(0);

    const missingSha = 'b'.repeat(64);
    const invalidMedia = await addFromMcp(ctx, {
      notes: [
        {
          deck_id: 'deck-1',
          notetype: 'basic',
          fields: { front: `![x](/media/${missingSha})`, back: 'b' }
        }
      ],
      activate: false
    });
    expect(invalidMedia.added).toEqual([]);
    expect(invalidMedia.errors[0]?.details).toMatchObject({
      reason: 'invalid_media',
      fieldId: 'front'
    });

    const malformedSound = await addFromMcp(ctx, {
      notes: [
        {
          deck_id: 'deck-1',
          notetype: 'basic',
          fields: { front: '[sound:not-a-sha]', back: 'b' }
        }
      ],
      activate: false
    });
    expect(malformedSound.errors[0]?.details).toMatchObject({ reason: 'invalid_media' });

    current.db
      .insert(media)
      .values({
        sha256: missingSha,
        createdAt: NOW,
        updatedAt: NOW,
        deletedAt: null,
        deviceId: null,
        serverSeq: 999,
        originalFilename: 'x.png',
        mime: 'image/png',
        size: 1
      })
      .run();
    const validMedia = await addFromMcp(ctx, {
      notes: [
        {
          deck_id: 'deck-1',
          notetype: 'basic',
          fields: { front: `![x](/media/${missingSha})`, back: 'b' }
        }
      ],
      activate: false
    });
    expect(validMedia.errors).toEqual([]);
    expect(validMedia.added).toHaveLength(1);
  });
});

describe('MCP update_note / get_note / delete_notes flows', () => {
  it('merges partial fields, replaces tags, audits and rejects stale versions or pending_delete', async () => {
    const added = await addFromMcp(ctx, {
      notes: [
        {
          deck_id: 'deck-1',
          notetype: 'basic',
          fields: { front: 'keep-front', back: 'old-back' },
          tags: ['old']
        }
      ],
      activate: false
    });
    const id = added.added[0]!.note_id;

    const updated = await update({ ...ctx, now: NOW + 10 }, id, {
      versionId: 'basic@1',
      fields: { back: 'new-back' },
      tags: ['new']
    });
    expect(updated).toMatchObject({ status: 'updated', noteId: id });
    const detail = getDetail(ctx, id);
    expect(detail.fields).toEqual({ front: 'keep-front', back: 'new-back' });
    expect(detail.tags).toEqual(['new']);
    expect(detail.group_name).toBeNull();
    expect(detail.cards).toHaveLength(1);
    expect(detail.cards[0]).toMatchObject({ note_id: id, template_id: null });

    const stale = await update(ctx, id, { versionId: 'basic@9', fields: { front: 'x' } });
    expect(stale).toEqual({ status: 'schema_changed', noteId: id, serverVersionId: 'basic@1' });

    const auditActions = current.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .all()
      .map((row) => row.action);
    expect(auditActions).toEqual(['mcp_add_notes', 'mcp_update_note']);
    expect(JSON.stringify(current.db.select().from(auditLog).all())).not.toContain('keep-front');

    markPendingDelete(ctx, [id]);
    await expect(update(ctx, id, { fields: { front: 'blocked' } })).rejects.toMatchObject({
      code: 'conflict',
      details: expect.objectContaining({ reason: 'pending_delete' })
    });
    expect(() => getDetail(ctx, 'missing')).toThrowError(
      expect.objectContaining({ code: 'not_found' })
    );
  });

  it('marks pending_delete idempotently and audits only when state changes', async () => {
    const added = await addFromMcp(ctx, {
      notes: [{ deck_id: 'deck-1', notetype: 'basic', fields: { front: 'f', back: 'b' } }],
      activate: true
    });
    const id = added.added[0]!.note_id;
    expect(queues()).toHaveLength(1);

    const first = markPendingDelete(ctx, [id, 'missing']);
    expect(first).toEqual({ updated: [id], missing: ['missing'] });
    expect(queues()).toEqual([]);
    const second = markPendingDelete(ctx, [id]);
    expect(second).toEqual({ updated: [], missing: [], unchanged: [id] });

    const row = current.db.select().from(note).where(eq(note.id, id)).get()!;
    expect(row.status).toBe('pending_delete');
    const deleteAudits = current.db
      .select()
      .from(auditLog)
      .all()
      .filter((item) => item.action === 'mcp_delete_notes');
    expect(deleteAudits).toHaveLength(1);
    expect(deleteAudits[0]!.targetIds).toEqual([id]);
  });
});
