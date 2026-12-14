/**
 * Round-trip wire contract test: every op payload the client actually
 * produces must pass the server's zod schemas in `shared/schema/sync.ts`
 * (F 3~4절). The schemas are the single source of truth; this test fails
 * whenever a client write action drifts from them.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import { BUILTIN_NOTE_TYPES } from '../../core/notetype/index.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from '../write/context.js';
import {
  saveNoteTypeLocally,
  upsertDeckLocally,
  upsertSettingsLocally
} from '../write/actions/entities.js';
import { saveNoteLocally } from '../write/actions/note.js';
import { reviewCardLocally } from '../write/actions/review.js';
import { undoLastReviewLocally } from '../write/actions/undo.js';
import { resetCardLocally } from '../write/actions/reset.js';
import { buryCardsLocally, setCardSuspendedLocally } from '../write/actions/card.js';
import { getSyncState } from './state.js';
import { createHttpTransport } from './http.js';
import { SYNC_PROTOCOL } from '../../shared/limits.js';
import {
  cardPayloadSchema,
  deckPayloadSchema,
  deleteNoteTagPayloadSchema,
  notePayloadSchema,
  noteTagPayloadSchema,
  noteTypePayloadSchema,
  pushRequestSchema,
  resetPayloadSchema,
  reviewPayloadSchema,
  settingsPayloadSchema,
  undoPayloadSchema
} from '../../shared/schema/sync.js';

const NOW = 1_700_000_000_000;

/** Mirrors the server dispatch in `service/sync/push.ts`. */
const wireSchemas = {
  'review:card': reviewPayloadSchema,
  'reset:card': resetPayloadSchema,
  'undo:card': undoPayloadSchema,
  'upsert:settings': settingsPayloadSchema,
  'upsert:deck': deckPayloadSchema,
  'upsert:note_type': noteTypePayloadSchema,
  'upsert:note': notePayloadSchema,
  'upsert:note_tag': noteTagPayloadSchema,
  'upsert:card': cardPayloadSchema,
  'delete:note_tag': deleteNoteTagPayloadSchema
} as const;

type WireKey = keyof typeof wireSchemas;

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

describe('client op payloads vs server wire zod (F 3~4절)', () => {
  it('passes every produced outbox op through the matching schema', async () => {
    // settings upsert (0/1 row flags become wire booleans)
    await upsertSettingsLocally(store, { timezone: 'UTC', day_start_hour: 4 }, NOW);

    // deck upsert
    await upsertDeckLocally(store, {
      id: 'deck-contract',
      groupName: 'Group::Sub',
      name: 'Contract Deck',
      now: NOW
    });

    // note type upsert (payload carries the whole version)
    await saveNoteTypeLocally(store, {
      typeId: 'custom-contract',
      name: 'Contract Type',
      definition: BUILTIN_NOTE_TYPES[0]!.definition,
      versionId: 'custom-contract@1',
      now: NOW
    });

    // note upsert + note_tag upserts, then a note_tag delete on re-save
    await saveNoteLocally(store, {
      id: 'note-contract',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Front', back: 'Back' },
      tags: ['tag-a', 'tag-b'],
      now: NOW
    });
    await saveNoteLocally(store, {
      id: 'note-contract',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Front edited', back: 'Back' },
      tags: ['tag-a'],
      now: NOW + 1
    });

    // review with a buried sibling → review op + card upsert (bury)
    await saveNoteLocally(store, {
      id: 'cloze-contract',
      deckId: 'deck-1',
      notetype: 'cloze',
      versionId: 'cloze@1',
      fields: { text: 'A {{c1::one}} and {{c2::two}}' },
      now: NOW + 2
    });
    const clozeCards = await db.card.where('note_id').equals('cloze-contract').toArray();
    expect(clozeCards).toHaveLength(2);
    const [first, second] = [...clozeCards].sort((a, b) => a.card_ord - b.card_ord);

    await reviewCardLocally(store, {
      cardId: second!.id,
      rating: Rating.Good,
      durationMs: 900,
      now: NOW + 3
    });

    // undo op
    await undoLastReviewLocally(store, { cardId: second!.id, now: NOW + 4 });

    // reset op
    await resetCardLocally(store, { cardId: first!.id, now: NOW + 5 });

    // card upserts: manual suspend and bury
    await setCardSuspendedLocally(store, {
      cardId: first!.id,
      suspended: true,
      now: NOW + 6
    });
    await buryCardsLocally(store, { cardIds: [second!.id], now: NOW + 7 });

    // Build the wire request exactly like `pushOutbox` does.
    const state = await getSyncState(db);
    const ops = await db.outbox.orderBy('device_seq').toArray();
    expect(ops.length).toBeGreaterThan(0);

    const wireOps = ops.map((op) => ({
      device_seq: op.device_seq,
      kind: op.kind,
      entity: op.entity,
      entity_id: op.entity_id,
      payload: op.payload,
      client_time: op.client_time
    }));

    const request = {
      protocol: SYNC_PROTOCOL,
      device_id: state.device_id,
      ack_seq: state.ack_seq,
      ops: wireOps
    };

    const requestParsed = pushRequestSchema.safeParse(request);
    if (!requestParsed.success) {
      throw new Error(`push request failed zod: ${requestParsed.error.message}`);
    }

    const kinds = new Set<string>();
    for (const op of ops) {
      const key = `${op.kind}:${op.entity}` as WireKey;
      const schema = wireSchemas[key];
      if (!schema) throw new Error(`no wire schema mapped for ${key}`);

      const parsed = schema.safeParse(op.payload);
      if (!parsed.success) {
        const paths = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
        throw new Error(
          `op ${op.device_seq} (${key}) failed zod: ${paths} — ${JSON.stringify(op.payload)}`
        );
      }
      kinds.add(key);
    }

    // Every op family the client can produce today was exercised.
    expect(kinds).toEqual(
      new Set([
        'review:card',
        'reset:card',
        'undo:card',
        'upsert:settings',
        'upsert:deck',
        'upsert:note_type',
        'upsert:note',
        'upsert:note_tag',
        'delete:note_tag',
        'upsert:card'
      ])
    );
  });
});

describe('media upload wire (F 4절)', () => {
  it('sends the file as the raw body with sha256 as a query parameter', async () => {
    const blob = new Blob(['media-bytes'], { type: 'image/png' });
    const sha = 'a'.repeat(64);
    let captured: { url: string; method: string; body: BodyInit | null | undefined } | null = null;

    const transport = createHttpTransport(async (input, init) => {
      captured = {
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body
      };
      return new Response(
        JSON.stringify({ sha256: sha, mime: 'image/png', size: 11, created: true }),
        {
          status: 200
        }
      );
    });

    const result = await transport.uploadMedia({ sha256: sha, mime: 'image/png', blob });

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ sha256: sha, mime: 'image/png', size: 11, created: true });
    expect(captured!.method).toBe('POST');
    expect(captured!.url).toContain(`/api/v1/media?sha256=${sha}`);
    expect(captured!.body).toBe(blob);
  });
});
