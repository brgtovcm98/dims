import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import { apiToken, auditLog, card, deck, note, noteTag } from '../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../db/testing.js';
import { createBearerVerifier } from './auth.js';
import { createDimsMcpHandler } from './handler.js';
import { configureSettings } from '../service/study/testing.js';
import { getStats } from '../service/study/index.js';

const NOW = 1_700_000_100_000;
const READ_TOKEN = 'read-token-value';
const WRITE_TOKEN = 'write-token-value';

let current: TestDatabase;

beforeEach(async () => {
  current = createTestDatabase(NOW - 100_000);
  configureSettings(current.db);
  for (const [id, name, raw, scopes] of [
    ['token-read', 'Read token', READ_TOKEN, ['read']],
    ['token-write', 'Write token', WRITE_TOKEN, ['write']]
  ] as const) {
    current.db
      .insert(apiToken)
      .values({
        id,
        name,
        tokenHash: await sha256HexOfText(raw),
        scopes: [...scopes],
        createdAt: NOW,
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null
      })
      .run();
  }
});

afterEach(() => {
  current.cleanup();
});

interface RpcEnvelope {
  result?: {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  token: string,
  id = 1
): Promise<{ status: number; body?: RpcEnvelope; raw?: unknown }> {
  const handler = createDimsMcpHandler({
    verifyToken: createBearerVerifier(current.db, () => NOW),
    getDb: () => current.db,
    now: () => NOW
  });
  const response = await handler(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args }
      })
    })
  );
  const text = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .at(-1);
    return { status: response.status, body: JSON.parse(data ?? '{}') as RpcEnvelope };
  }
  const parsed = JSON.parse(text) as unknown;
  return {
    status: response.status,
    body: parsed as RpcEnvelope,
    raw: parsed
  };
}

async function postRpc(
  body: unknown,
  token: string
): Promise<{ status: number; raw: unknown; text: string }> {
  const handler = createDimsMcpHandler({
    verifyToken: createBearerVerifier(current.db, () => NOW),
    getDb: () => current.db,
    now: () => NOW
  });
  const response = await handler(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    })
  );
  const text = await response.text();
  let raw: unknown = text;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    // SSE batch responses stay as text; callers that assert JSON use single messages.
  }
  return { status: response.status, raw, text };
}

function batchBody(calls: Array<{ id: number; name: string; args?: Record<string, unknown> }>) {
  return calls.map((call) => ({
    jsonrpc: '2.0',
    id: call.id,
    method: 'tools/call',
    params: { name: call.name, arguments: call.args ?? {} }
  }));
}

describe('MCP tools over Streamable HTTP (E 3·4절)', () => {
  it('rejects a read token JSON-RPC batch with any write tool and leaves data untouched', async () => {
    const body = batchBody([
      { id: 1, name: 'list_decks' },
      { id: 2, name: 'create_deck', args: { name: 'Batch Bypass Deck' } }
    ]);
    const result = await postRpc(body, READ_TOKEN);
    expect(result.status).toBe(403);
    expect(result.raw).toEqual({
      error: {
        code: 'forbidden',
        message: 'Token scope does not allow this tool',
        details: { tool: 'create_deck', required_scope: 'write' }
      }
    });
    expect(current.db.select().from(deck).all()).toHaveLength(0);
  });

  it('allows a write token JSON-RPC batch with a read and a write tool', async () => {
    const body = batchBody([
      { id: 1, name: 'list_decks' },
      { id: 2, name: 'create_deck', args: { name: 'Batch Allowed Deck' } }
    ]);
    const result = await postRpc(body, WRITE_TOKEN);
    expect(result.status).toBe(200);
    expect(
      current.db.select().from(deck).where(eq(deck.name, 'Batch Allowed Deck')).all()
    ).toHaveLength(1);
  });

  it('does not treat an unknown tool name as an allowed read scope', async () => {
    const result = await postRpc(batchBody([{ id: 1, name: 'not_a_real_tool' }]), READ_TOKEN);
    expect(result.status).toBe(403);
    expect(result.raw).toEqual({
      error: {
        code: 'forbidden',
        message: 'Token scope does not allow this tool',
        details: { tool: 'not_a_real_tool', required_scope: 'write' }
      }
    });
  });
  it('rejects a read token write tool call with HTTP 403 and leaves data untouched', async () => {
    const result = await callTool(
      'add_notes',
      {
        notes: [{ deck_id: 'missing', notetype: 'basic', fields: { front: 'a', back: 'b' } }]
      },
      READ_TOKEN
    );
    expect(result.status).toBe(403);
    expect(result.raw).toEqual({
      error: {
        code: 'forbidden',
        message: 'Token scope does not allow this tool',
        details: { tool: 'add_notes', required_scope: 'write' }
      }
    });
    expect(current.db.select().from(note).all()).toHaveLength(0);
  });

  it('runs the write → review → read tool flow and audits without card content', async () => {
    const deckResult = await callTool(
      'create_deck',
      { name: 'MCP Deck', group_name: 'MCP Group', description: 'from mcp' },
      WRITE_TOKEN
    );
    expect(deckResult.status).toBe(200);
    expect(deckResult.body?.result?.isError).toBeUndefined();
    const deck = deckResult.body?.result?.structuredContent as {
      id: string;
      group_name: string;
      name: string;
    };
    expect(deck).toMatchObject({ group_name: 'MCP Group', name: 'MCP Deck' });

    const addedResult = await callTool(
      'add_notes',
      {
        notes: [
          {
            deck_id: deck.id,
            notetype: 'basic',
            fields: { front: 'secret-front-value', back: 'secret-back-value' },
            tags: ['mcp-tag']
          }
        ]
      },
      WRITE_TOKEN,
      2
    );
    expect(addedResult.body?.result?.isError).toBeUndefined();
    const added = addedResult.body?.result?.structuredContent as {
      added: Array<{ index: number; note_id: string; card_ids: string[] }>;
      status: string;
      errors: unknown[];
    };
    expect(added.status).toBe('draft');
    expect(added.errors).toEqual([]);
    expect(added.added).toHaveLength(1);
    const noteId = added.added[0]!.note_id;
    const cardId = added.added[0]!.card_ids[0]!;

    const row = current.db.select().from(note).where(eq(note.id, noteId)).get()!;
    expect(row.status).toBe('draft');
    expect(row.source).toBe('mcp');
    expect(row.sourceRef).toBe('2');
    expect(
      getStats({ db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' }).decks[0]?.counts.new
    ).toBe(0);

    const detailResult = await callTool('get_note', { id: noteId }, READ_TOKEN, 3);
    expect(detailResult.body?.result?.isError).toBeUndefined();
    const detail = detailResult.body?.result?.structuredContent as {
      note: {
        id: string;
        status: string;
        tags: string[];
        cards: Array<{ id: string; template_id: string | null }>;
      };
    };
    expect(detail.note).toMatchObject({
      id: noteId,
      status: 'draft',
      tags: ['mcp-tag']
    });
    expect(detail.note.cards[0]).toMatchObject({ id: cardId, template_id: null });

    const staleUpdate = await callTool(
      'update_note',
      { id: noteId, version_id: 'basic@9', fields: { back: 'changed' } },
      WRITE_TOKEN,
      4
    );
    expect(staleUpdate.body?.result?.isError).toBe(true);
    expect(staleUpdate.body?.result?.structuredContent).toMatchObject({
      error: {
        code: 'conflict',
        details: { reason: 'schema_changed', note_id: noteId, server_version_id: 'basic@1' }
      }
    });

    const updateResult = await callTool(
      'update_note',
      {
        id: noteId,
        version_id: 'basic@1',
        fields: { back: 'changed-back' },
        tags: ['mcp-tag', 'new-tag']
      },
      WRITE_TOKEN,
      5
    );
    expect(updateResult.body?.result?.isError).toBeUndefined();
    expect(updateResult.body?.result?.structuredContent).toMatchObject({
      note_id: noteId,
      status: 'updated'
    });
    const updated = current.db.select().from(note).where(eq(note.id, noteId)).get()!;
    expect(updated.fields).toEqual({ front: 'secret-front-value', back: 'changed-back' });
    expect(
      current.db
        .select()
        .from(noteTag)
        .where(eq(noteTag.noteId, noteId))
        .all()
        .map((t) => t.tag)
        .sort()
    ).toEqual(['mcp-tag', 'new-tag']);

    const searchResult = await callTool(
      'search_notes',
      { query: 'secret-front', tag: 'new-tag', status: 'draft' },
      READ_TOKEN,
      6
    );
    expect(searchResult.body?.result?.isError).toBeUndefined();
    expect(
      (searchResult.body?.result?.structuredContent as { notes: Array<{ id: string }> }).notes.map(
        (n) => n.id
      )
    ).toEqual([noteId]);

    const suspendResult = await callTool(
      'suspend_cards',
      { card_ids: [cardId], suspended: true },
      WRITE_TOKEN,
      7
    );
    expect(suspendResult.body?.result?.structuredContent).toMatchObject({
      updated: [cardId],
      unchanged: [],
      missing: []
    });
    expect(current.db.select().from(card).where(eq(card.id, cardId)).get()?.suspended).toBe(true);

    const deleteResult = await callTool('delete_notes', { note_ids: [noteId] }, WRITE_TOKEN, 8);
    expect(deleteResult.body?.result?.isError).toBeUndefined();
    expect(deleteResult.body?.result?.content?.[0]?.text).toContain(
      '웹 UI의 AI 검토 탭에서 최종 확인 후 삭제됩니다'
    );
    expect(deleteResult.body?.result?.structuredContent).toMatchObject({
      updated: [noteId],
      unchanged: [],
      missing: []
    });
    const repeated = await callTool('delete_notes', { note_ids: [noteId] }, WRITE_TOKEN, 9);
    expect(repeated.body?.result?.structuredContent).toMatchObject({
      updated: [],
      unchanged: [noteId],
      missing: []
    });
    expect(current.db.select().from(note).where(eq(note.id, noteId)).get()?.status).toBe(
      'pending_delete'
    );

    const deckList = await callTool('list_decks', {}, READ_TOKEN, 10);
    expect(deckList.body?.result?.structuredContent).toMatchObject({
      decks: [expect.objectContaining({ id: deck.id, name: 'MCP Deck' })]
    });

    const statsResult = await callTool('get_stats', {}, READ_TOKEN, 11);
    expect(statsResult.body?.result?.structuredContent).toMatchObject({
      today: { reviewed: 0, study_ms: 0 },
      retention_30d: null,
      decks: expect.arrayContaining([expect.objectContaining({ id: deck.id })])
    });

    const typeList = await callTool('list_note_types', {}, READ_TOKEN, 12);
    expect(typeList.body?.result?.structuredContent).toMatchObject({
      note_types: expect.arrayContaining([expect.objectContaining({ id: 'basic' })])
    });
    const typeDetail = await callTool('get_note_type', { id: 'basic' }, READ_TOKEN, 13);
    expect(typeDetail.body?.result?.structuredContent).toMatchObject({
      id: 'basic',
      version_id: 'basic@1',
      definition: expect.objectContaining({ sort_field_id: 'front' })
    });

    const audits = current.db.select().from(auditLog).all();
    expect(audits.map((item) => item.action).sort()).toEqual(
      [
        'mcp_add_notes',
        'mcp_create_deck',
        'mcp_delete_notes',
        'mcp_suspend_cards',
        'mcp_update_note'
      ].sort()
    );
    const auditText = JSON.stringify(audits);
    expect(auditText).not.toContain('secret-front-value');
    expect(auditText).not.toContain('secret-back-value');
    expect(auditText).not.toContain(WRITE_TOKEN);
    expect(auditText).not.toContain('tokenHash');
  });
});
