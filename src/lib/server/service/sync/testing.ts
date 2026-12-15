import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { card, deck, device } from '../../db/schema.js';
import type { SyncOp, SyncOpResult } from '../../../shared/schema/sync.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { configureSettings } from '../study/testing.js';
import { pushSync } from './push.js';
import type { SyncContext } from './types.js';

export const SYNC_NOW = Date.parse('2026-05-01T10:00:00.000Z');
export const SYNC_TZ = 'UTC';

let sequence = 1_000;

export function nextSeq(): number {
  sequence += 1;
  return sequence;
}

export function setupSync(now = SYNC_NOW): TestDatabase {
  const db = createTestDatabase(now);
  configureSettings(db.db);
  return db;
}

export function insertDevice(
  db: TestDatabase,
  input: { id: string; revokedAt?: number | null }
): void {
  db.db
    .insert(device)
    .values({
      id: input.id,
      name: input.id,
      userAgent: null,
      lastSyncAt: null,
      lastServerSeq: 0,
      lastAppliedSeq: 0,
      clockOffsetMs: 0,
      revokedAt: input.revokedAt ?? null
    })
    .run();
}

export function ctxFor(db: TestDatabase, deviceId: string, now = SYNC_NOW): SyncContext {
  return { db: db.db, now, deviceId };
}

/**
 * Creates a note type through the real sync push handler (F 5절). Test-only
 * helper so fixtures exercise `handleNoteTypeUpsert` rather than a duplicate
 * service implementation.
 */
export async function pushNoteType(
  db: TestDatabase,
  input: {
    id: string;
    name: string;
    versionId: string;
    definition: NoteTypeDefinition;
    parentId?: string | null;
    currentVersionId?: string | null;
    createdAt?: number;
    updatedAt?: number;
    deviceId?: string;
    now?: number;
  }
): Promise<SyncOpResult> {
  const deviceId = input.deviceId ?? 'sync-test-device';
  const existingDevice = db.db
    .select({ id: device.id })
    .from(device)
    .where(eq(device.id, deviceId))
    .get();
  if (!existingDevice) {
    insertDevice(db, { id: deviceId });
  }

  const createdAt = input.createdAt ?? SYNC_NOW;
  const updatedAt = input.updatedAt ?? createdAt;
  const response = await pushSync(ctxFor(db, deviceId, input.now ?? SYNC_NOW), {
    protocol: SYNC_PROTOCOL,
    device_id: deviceId,
    ack_seq: 0,
    ops: [
      {
        device_seq: nextSeq(),
        kind: 'upsert',
        entity: 'note_type',
        entity_id: input.id,
        client_time: updatedAt,
        payload: {
          id: input.id,
          name: input.name,
          current_version_id: input.currentVersionId ?? input.versionId,
          archived_at: null,
          created_at: createdAt,
          updated_at: updatedAt,
          deleted_at: null,
          device_id: deviceId,
          version: {
            id: input.versionId,
            type_id: input.id,
            parent_id: input.parentId ?? null,
            definition: input.definition,
            created_at: createdAt,
            device_id: deviceId
          }
        }
      }
    ]
  });
  return response.results[0]!;
}

export function deckOp(
  seq: number,
  input: {
    id: string;
    name: string;
    groupName?: string | null;
    updatedAt?: number;
    deviceId?: string;
  }
): SyncOp {
  const updatedAt = input.updatedAt ?? SYNC_NOW;
  return {
    device_seq: seq,
    kind: 'upsert',
    entity: 'deck',
    entity_id: input.id,
    client_time: updatedAt,
    payload: {
      id: input.id,
      group_name: input.groupName ?? null,
      name: input.name,
      description: '',
      created_at: updatedAt,
      updated_at: updatedAt,
      deleted_at: null,
      device_id: input.deviceId ?? 'device-1'
    }
  };
}

export function noteOp(
  seq: number,
  input: {
    id: string;
    deckId: string;
    fields: Record<string, string>;
    updatedAt?: number;
    versionId?: string;
    notetype?: string;
    originalVersionId?: string;
    status?: string;
    deviceId?: string;
  }
): SyncOp {
  const updatedAt = input.updatedAt ?? SYNC_NOW;
  return {
    device_seq: seq,
    kind: 'upsert',
    entity: 'note',
    entity_id: input.id,
    client_time: updatedAt,
    payload: {
      id: input.id,
      deck_id: input.deckId,
      notetype: input.notetype ?? 'basic',
      version_id: input.versionId ?? `${input.notetype ?? 'basic'}@1`,
      ...(input.originalVersionId === undefined
        ? {}
        : { original_version_id: input.originalVersionId }),
      fields: input.fields,
      status: input.status ?? 'active',
      source: 'ui',
      created_at: updatedAt,
      updated_at: updatedAt,
      deleted_at: null,
      device_id: input.deviceId ?? 'device-1'
    }
  };
}

export function reviewOp(
  seq: number,
  cardRow: typeof card.$inferSelect,
  input: {
    rating: number;
    reviewTime: number;
    buriedCardIds?: string[];
    deviceId?: string;
    snapshot?: Partial<typeof card.$inferSelect>;
  }
): SyncOp {
  const row = { ...cardRow, ...input.snapshot };
  return {
    device_seq: seq,
    kind: 'review',
    entity: 'card',
    entity_id: row.id,
    client_time: input.reviewTime,
    payload: {
      card_id: row.id,
      rating: input.rating,
      review_time: input.reviewTime,
      duration_ms: 1_000,
      state_before: row.state,
      due_before: row.dueAt,
      last_review_before: row.lastReviewAt,
      stability_before: row.stability,
      stability_fast_before: row.stabilityFast,
      difficulty_before: row.difficulty,
      step_before: row.step,
      reps_before: row.reps,
      lapses_before: row.lapses,
      buried_card_ids: input.buriedCardIds ?? []
    }
  };
}

export function undoOp(
  seq: number,
  cardId: string,
  input: { reviewId?: string; createdAt?: number } = {}
): SyncOp {
  return {
    device_seq: seq,
    kind: 'undo',
    entity: 'card',
    entity_id: cardId,
    client_time: input.createdAt ?? SYNC_NOW,
    payload: {
      card_id: cardId,
      ...(input.reviewId === undefined ? {} : { review_id: input.reviewId }),
      ...(input.createdAt === undefined ? {} : { created_at: input.createdAt })
    }
  };
}

export function deleteNoteOp(seq: number, noteId: string, updatedAt = SYNC_NOW): SyncOp {
  return {
    device_seq: seq,
    kind: 'delete',
    entity: 'note',
    entity_id: noteId,
    client_time: updatedAt,
    payload: { updated_at: updatedAt, deleted_at: updatedAt, device_id: 'device-1' }
  };
}

export function deleteDeckOp(seq: number, deckId: string, updatedAt = SYNC_NOW): SyncOp {
  return {
    device_seq: seq,
    kind: 'delete',
    entity: 'deck',
    entity_id: deckId,
    client_time: updatedAt,
    payload: { updated_at: updatedAt, deleted_at: updatedAt, device_id: 'device-1' }
  };
}

export function deleteTagOp(
  seq: number,
  noteId: string,
  tag: string,
  updatedAt = SYNC_NOW
): SyncOp {
  return {
    device_seq: seq,
    kind: 'delete',
    entity: 'note_tag',
    entity_id: `${noteId}:${tag}`,
    client_time: updatedAt,
    payload: { note_id: noteId, tag, updated_at: updatedAt, deleted_at: updatedAt }
  };
}

export function settingsOp(
  seq: number,
  input: { timezone: string; dayStartHour: number; updatedAt?: number; deviceId?: string }
): SyncOp {
  const updatedAt = input.updatedAt ?? SYNC_NOW;
  return {
    device_seq: seq,
    kind: 'upsert',
    entity: 'settings',
    entity_id: 'singleton',
    client_time: updatedAt,
    payload: {
      id: 'singleton',
      timezone: input.timezone,
      day_start_hour: input.dayStartHour,
      created_at: SYNC_NOW,
      updated_at: updatedAt,
      device_id: input.deviceId ?? 'device-1'
    }
  };
}

export function noteTypeOp(
  seq: number,
  input: {
    id?: string;
    versionId?: string;
    parentId?: string | null;
    fieldName?: string;
    updatedAt?: number;
    deviceId?: string;
  } = {}
): SyncOp {
  const id = input.id ?? 'custom-1';
  const versionId = input.versionId ?? 'version-1';
  const updatedAt = input.updatedAt ?? SYNC_NOW;
  return {
    device_seq: seq,
    kind: 'upsert',
    entity: 'note_type',
    entity_id: id,
    client_time: updatedAt,
    payload: {
      id,
      name: 'Custom',
      current_version_id: versionId,
      archived_at: null,
      created_at: updatedAt,
      updated_at: updatedAt,
      deleted_at: null,
      device_id: input.deviceId ?? 'device-1',
      version: {
        id: versionId,
        type_id: id,
        parent_id: input.parentId ?? null,
        definition: {
          fields: [
            { id: 'front', name: input.fieldName ?? '앞면', kind: 'markdown', required: true }
          ],
          sort_field_id: 'front',
          templates: [
            {
              id: 't1',
              name: 'T',
              mode: 'blocks',
              front: [{ field_id: 'front', style: 'body' }],
              back: [{ field_id: 'front', style: 'body' }]
            }
          ],
          css: ''
        },
        created_at: updatedAt,
        device_id: input.deviceId ?? 'device-1'
      }
    }
  };
}

export function cardUpsertOp(
  seq: number,
  cardId: string,
  input: {
    suspended: boolean;
    buriedUntil?: number | null;
    updatedAt?: number;
    extra?: Record<string, unknown>;
  }
): SyncOp {
  const updatedAt = input.updatedAt ?? SYNC_NOW;
  return {
    device_seq: seq,
    kind: 'upsert',
    entity: 'card',
    entity_id: cardId,
    client_time: updatedAt,
    payload: {
      id: cardId,
      suspended: input.suspended,
      buried_until: input.buriedUntil ?? null,
      updated_at: updatedAt,
      device_id: 'device-1',
      ...(input.extra ?? {})
    }
  };
}

export function resetOp(seq: number, cardId: string, reviewTime = SYNC_NOW): SyncOp {
  return {
    device_seq: seq,
    kind: 'reset',
    entity: 'card',
    entity_id: cardId,
    client_time: reviewTime,
    payload: { card_id: cardId, review_time: reviewTime }
  };
}

export function cardRowOf(db: TestDatabase, id: string): typeof card.$inferSelect {
  const row = db.db.select().from(card).where(eq(card.id, id)).get();
  if (!row) throw new Error(`card not found: ${id}`);
  return row;
}

export function deckRowOf(db: TestDatabase, id: string): typeof deck.$inferSelect {
  const row = db.db.select().from(deck).where(eq(deck.id, id)).get();
  if (!row) throw new Error(`deck not found: ${id}`);
  return row;
}
