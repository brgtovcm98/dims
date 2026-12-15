import { afterEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { apiToken, auditLog } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { list, record } from './index.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;
let ctx: ServiceContext;

afterEach(() => {
  current.cleanup();
});

function setup(): void {
  current = createTestDatabase(NOW - 100_000);
  ctx = { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' };
  for (const id of ['token-1', 'token-2']) {
    current.db
      .insert(apiToken)
      .values({
        id,
        name: id,
        tokenHash: `hash-${id}`,
        scopes: ['read'],
        createdAt: NOW,
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null
      })
      .run();
  }
}

describe('audit service (E 2·5절)', () => {
  it('records append-only rows and lists newest first with filters and cursor pagination', () => {
    setup();
    record(
      ctx.db,
      { now: NOW, actor: 'mcp', tokenId: 'token-1' },
      'mcp_add_notes',
      ['n1'],
      'added 1 notes'
    );
    record(
      ctx.db,
      { now: NOW + 1, actor: 'ui' },
      'token_issue',
      ['token-2'],
      'token issued (scopes: read)'
    );
    record(
      ctx.db,
      { now: NOW + 2, actor: 'sync' },
      'deck_name_conflict',
      ['d1'],
      'renamed to Deck (2)'
    );
    record(
      ctx.db,
      { now: NOW + 3, actor: 'mcp', tokenId: 'token-1' },
      'mcp_delete_notes',
      ['n2'],
      'marked 1 notes pending_delete'
    );

    expect(current.db.select().from(auditLog).all()).toHaveLength(4);

    const all = list(ctx, { limit: 50 });
    expect(all.items.map((item) => item.action)).toEqual([
      'mcp_delete_notes',
      'deck_name_conflict',
      'token_issue',
      'mcp_add_notes'
    ]);
    expect(all.items[0]).toMatchObject({
      actor: 'mcp',
      token_id: 'token-1',
      target_ids: ['n2'],
      summary: 'marked 1 notes pending_delete'
    });

    const pageOne = list(ctx, { limit: 2 });
    expect(pageOne.items).toHaveLength(2);
    expect(pageOne.next_cursor).not.toBeNull();
    const pageTwo = list(ctx, { limit: 2, cursor: pageOne.next_cursor! });
    expect(pageTwo.items).toHaveLength(2);
    expect(pageTwo.next_cursor).toBeNull();
    expect([...pageOne.items, ...pageTwo.items].map((item) => item.action)).toEqual(
      all.items.map((item) => item.action)
    );

    expect(list(ctx, { limit: 50, actor: 'mcp' }).items).toHaveLength(2);
    expect(list(ctx, { limit: 50, token_id: 'token-1' }).items).toHaveLength(2);
    expect(list(ctx, { limit: 50, action: 'token_issue' }).items).toHaveLength(1);
    expect(
      list(ctx, { limit: 50, from: NOW + 1, to: NOW + 2 }).items.map((item) => item.action)
    ).toEqual(['deck_name_conflict', 'token_issue']);
  });

  it('rejects malformed cursors and inverted ranges', () => {
    setup();
    expect(() => list(ctx, { limit: 10, cursor: 'bad' })).toThrowError(
      expect.objectContaining({
        code: 'invalid_input',
        details: expect.objectContaining({ reason: 'invalid_cursor' })
      })
    );
    expect(() => list(ctx, { limit: 10, cursor: 'abc:missing' })).toThrowError(
      expect.objectContaining({ code: 'invalid_input' })
    );
    expect(() => list(ctx, { limit: 10, from: 10, to: 5 })).toThrowError(
      expect.objectContaining({
        code: 'invalid_input',
        details: expect.objectContaining({ reason: 'invalid_range' })
      })
    );
  });
});
