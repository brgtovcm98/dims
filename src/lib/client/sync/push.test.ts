import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import { upsertDeckLocally } from '../write/actions/entities.js';
import { pushOutbox } from './push.js';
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
            reason: 'note type version conflict'
          }
        ]
      }
    });

    const outcome = await pushOutbox(db, transport, () => NOW);
    expect(outcome.conflicts).toBe(1);
    expect((await db.schema_conflict.get(1))?.version_id).toBe('basic@1');
    expect(await db.outbox.count()).toBe(0);
  });
});
