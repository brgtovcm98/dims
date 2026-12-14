import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import { saveNoteTypeLocally, upsertDeckLocally } from '../write/actions/entities.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { applyNoteVersionLocally } from '../write/actions/version.js';
import { customCardId } from '../../core/ids/uuidv5.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { pushOutbox, reconcileServerCardIds } from './push.js';
import type { PushResponse, SyncTransport } from './protocol.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
});

afterEach(async () => {
  await db.delete();
});

function transportReturning(body: Partial<PushResponse>): SyncTransport {
  return {
    async push(request) {
      return {
        status: 200,
        body: {
          applied_through: request.ops.at(-1)?.device_seq ?? 0,
          server_time: NOW,
          results: request.ops.map((op) => ({
            device_seq: op.device_seq,
            status: 'applied' as const
          })),
          ...body
        }
      };
    },
    async pull() {
      return { status: 200, body: null };
    },
    async uploadMedia() {
      return { status: 200, body: null };
    }
  };
}

describe('pushOutbox', () => {
  it('applies a server deck rename locally', async () => {
    await upsertDeckLocally(store, {
      id: 'deck-new',
      groupName: 'Group',
      name: 'English',
      now: NOW
    });

    const transport = transportReturning({});
    transport.push = async (request) => ({
      status: 200,
      body: {
        applied_through: request.ops[0].device_seq,
        server_time: NOW,
        results: [
          {
            device_seq: request.ops[0].device_seq,
            status: 'conflict_resolved',
            renamed_to: 'English (2)'
          }
        ]
      }
    });

    const outcome = await pushOutbox(db, transport, () => NOW);
    expect(outcome.renamedDecks).toEqual([{ id: 'deck-new', name: 'English (2)' }]);
    expect((await db.deck.get('deck-new'))?.name).toBe('English (2)');
    expect(await db.outbox.count()).toBe(0);
  });

  it('reconciles template metadata (card_ord/template_id/deck_id) for existing and revived cards', async () => {
    const block = (id: string, front: string, back: string) => ({
      id,
      name: id,
      mode: 'blocks' as const,
      front: [{ field_id: front, style: 'body' as const }],
      back: [{ field_id: back, style: 'body' as const }]
    });
    const base = (templates: NoteTypeDefinition['templates']): NoteTypeDefinition => ({
      fields: [
        { id: 'front', name: '앞면', kind: 'markdown', required: true },
        { id: 'back', name: '뒷면', kind: 'markdown', required: false }
      ],
      sort_field_id: 'front',
      templates,
      css: ''
    });
    const t1 = block('t1', 'front', 'back');
    const t2 = block('t2', 'back', 'front');
    await saveNoteTypeLocally(store, {
      typeId: 'custom-order',
      name: 'Order',
      definition: base([t1, t2]),
      versionId: 'v1',
      parentId: null,
      now: NOW
    });
    await saveNoteLocally(store, {
      id: 'note-1',
      deckId: 'deck-1',
      notetype: 'custom-order',
      versionId: 'v1',
      fields: { front: 'hello', back: 'world' },
      now: NOW + 1
    });
    const t1Id = await customCardId('note-1', 't1');
    const t2Id = await customCardId('note-1', 't2');

    await saveNoteTypeLocally(store, {
      typeId: 'custom-order',
      name: 'Order',
      definition: base([t2, t1]),
      versionId: 'v2',
      parentId: 'v1',
      now: NOW + 10
    });
    await applyNoteVersionLocally(store, {
      noteId: 'note-1',
      toVersionId: 'v2',
      now: NOW + 20
    });
    // Simulate stale metadata on this device; reconcile must follow cardgen.
    const staleT1 = (await db.card.get(t1Id))!;
    const staleT2 = (await db.card.get(t2Id))!;
    await db.card.put({
      ...staleT1,
      state: 2,
      reps: 3,
      template_id: 't1',
      card_ord: 0,
      deck_id: 'deck-1'
    });
    await db.card.put({
      ...staleT2,
      template_id: 't2',
      card_ord: 1,
      deleted_at: NOW,
      deck_id: 'deck-1'
    });
    await upsertDeckLocally(store, {
      id: 'deck-2',
      groupName: null,
      name: 'Deck 2',
      now: NOW + 30
    });
    const note = (await db.note.get('note-1'))!;
    await db.note.put({ ...note, deck_id: 'deck-2' });

    await reconcileServerCardIds(db, 'note-1', [t1Id, t2Id], NOW + 40);
    const t1Row = (await db.card.get(t1Id))!;
    const t2Row = (await db.card.get(t2Id))!;
    expect(t1Row).toMatchObject({
      template_id: 't1',
      card_ord: 1,
      deck_id: 'deck-2',
      state: 2,
      reps: 3
    });
    expect(t2Row).toMatchObject({
      template_id: 't2',
      card_ord: 0,
      deck_id: 'deck-2',
      deleted_at: null
    });
  });

  it('moves a version-conflict note into schema_conflict', async () => {
    await upsertDeckLocally(store, {
      id: 'deck-new',
      groupName: 'Group',
      name: 'English',
      now: NOW
    });
    // Reuse the deck op as a stand-in for a rejected note payload.
    const op = (await db.outbox.toArray())[0];
    await db.outbox.delete(op.device_seq);
    await db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-1',
      payload: { id: 'note-1', version_id: 'basic@1' },
      client_time: NOW
    });

    const transport = transportReturning({});
    transport.push = async (request) => ({
      status: 200,
      body: {
        applied_through: 1,
        server_time: NOW,
        results: [
          {
            device_seq: request.ops[0].device_seq,
            status: 'rejected',
            reason: 'schema_changed'
          }
        ]
      }
    });

    const outcome = await pushOutbox(db, transport, () => NOW);
    expect(outcome.conflicts).toBe(1);
    expect(outcome.ackSeq).toBe(0);
    expect(await db.schema_conflict.get(1)).toMatchObject({
      note_id: 'note-1',
      version_id: 'basic@1',
      reason: 'schema_changed'
    });
    // F 5절: the original outbox op is preserved for conflict recovery.
    expect(await db.outbox.count()).toBe(1);
    expect((await db.outbox.get(1))?.entity_id).toBe('note-1');
  });

  it('deletes non-conflict rejections from the outbox', async () => {
    await upsertDeckLocally(store, {
      id: 'deck-invalid',
      groupName: 'Group',
      name: 'Invalid',
      now: NOW
    });
    const transport = transportReturning({});
    transport.push = async (request) => ({
      status: 200,
      body: {
        applied_through: request.ops[0].device_seq,
        server_time: NOW,
        results: [
          { device_seq: request.ops[0].device_seq, status: 'rejected', reason: 'invalid_input' }
        ]
      }
    });

    const outcome = await pushOutbox(db, transport, () => NOW);
    expect(outcome.conflicts).toBe(0);
    expect(await db.schema_conflict.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });
});
