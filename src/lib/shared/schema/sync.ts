/**
 * Wire schemas for the sync protocol (F 3~5절, I 5절, I 10절).
 *
 * Payload rows use the snake_case column names of the synced tables so the
 * same shape can move between IndexedDB and SQLite without renaming. Sync
 * columns sent by a device are accepted but the server always assigns its own
 * `server_seq` and never trusts the client's card schedule columns.
 */
import { z } from 'zod';
import { normalizeTag } from '../../core/text/normalize.js';
import { SYNC_PUSH_MAX_OPS } from '../limits.js';
import {
  SETTINGS_INTEGER_MINIMUMS,
  isValidSettingsSteps,
  isValidSettingsWeights,
  isValidTimezone
} from '../settings.js';
import { NOTE_SOURCES, NOTE_STATUSES } from '../types.js';

const integer = z.number().int();
const settingsInteger = integer.refine(Number.isSafeInteger, {
  message: 'expected a safe integer'
});
const nullableInteger = integer.nullable();
const timestamp = integer.min(0);
const nullableTimestamp = nullableInteger;
const syncTag = z
  .string()
  .min(1)
  .refine((value) => normalizeTag(value).length > 0, { message: 'tag must not be empty' });

export const syncOpKindSchema = z.enum(['review', 'reset', 'undo', 'upsert', 'delete']);
export const syncEntitySchema = z.enum([
  'settings',
  'deck',
  'note_type',
  'note',
  'card',
  'note_tag'
]);

export const syncOpSchema = z.object({
  device_seq: integer.positive(),
  kind: syncOpKindSchema,
  entity: z.string().min(1),
  entity_id: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  client_time: timestamp
});

export type SyncOp = z.infer<typeof syncOpSchema>;

export const pushRequestSchema = z.object({
  protocol: integer,
  device_id: z.string().min(1),
  ack_seq: integer.min(0),
  ops: z.array(syncOpSchema).max(SYNC_PUSH_MAX_OPS)
});

export type PushRequest = z.infer<typeof pushRequestSchema>;

export const pullQuerySchema = z.object({
  protocol: z.coerce.number().int(),
  since: z.coerce.number().int().min(0).default(0),
  epoch: z.string().min(1).optional(),
  counts: z
    .union([z.literal('1'), z.literal('0')])
    .optional()
    .transform((value) => value === '1'),
  /**
   * Full-pull continuation marker (F 4절): the `purged_through_seq` returned
   * on the first page of a pull that started at `since=0`. Only sent on
   * subsequent pages of that full pull; absent on incremental pulls.
   */
  full_purge_seq: z.coerce.number().int().min(0).optional()
});

export type PullQuery = z.infer<typeof pullQuerySchema>;

// --- upsert payloads -------------------------------------------------------

export const settingsPayloadSchema = z.object({
  id: z.string().default('singleton'),
  timezone: z
    .string()
    .min(1)
    .refine((value) => value === value.trim() && isValidTimezone(value), {
      message: 'unknown timezone'
    }),
  day_start_hour: integer.min(0).max(23),
  theme: z.enum(['system', 'light', 'dark']).optional().default('system'),
  mcp_notes_as_draft: z.boolean().optional().default(true),
  desired_retention: z.number().gt(0).lt(1).optional().default(0.9),
  learning_steps: z
    .string()
    .refine(isValidSettingsSteps, { message: 'invalid learning_steps' })
    .optional()
    .default('1m 10m'),
  relearning_steps: z
    .string()
    .refine(isValidSettingsSteps, { message: 'invalid relearning_steps' })
    .optional()
    .default('10m'),
  maximum_interval: settingsInteger
    .min(SETTINGS_INTEGER_MINIMUMS.maximumInterval)
    .optional()
    .default(36500),
  enable_fuzz: z.boolean().optional().default(true),
  new_per_day: settingsInteger.min(SETTINGS_INTEGER_MINIMUMS.newPerDay).optional().default(20),
  reviews_per_day: settingsInteger
    .min(SETTINGS_INTEGER_MINIMUMS.reviewsPerDay)
    .optional()
    .default(200),
  bury_siblings: z.boolean().optional().default(true),
  leech_threshold: settingsInteger
    .min(SETTINGS_INTEGER_MINIMUMS.leechThreshold)
    .optional()
    .default(8),
  leech_action: z.enum(['tag_and_suspend', 'tag_only']).optional().default('tag_and_suspend'),
  model: z.literal('FSRS-7').optional().default('FSRS-7'),
  weights: z
    .array(z.number().refine((value) => Number.isFinite(value), { message: 'expected finite' }))
    .refine(isValidSettingsWeights, { message: 'invalid weights' })
    .optional()
    .default([]),
  weights_version: settingsInteger.min(1).optional().default(1),
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export const deckPayloadSchema = z.object({
  id: z.string().min(1),
  group_name: z.string().nullable().optional(),
  name: z.string().min(1),
  description: z.string().optional().default(''),
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export const noteTypeVersionPayloadSchema = z.object({
  id: z.string().min(1),
  type_id: z.string().min(1),
  parent_id: z.string().nullable().optional(),
  definition: z.unknown(),
  created_at: timestamp,
  device_id: z.string().nullable().optional()
});

export const noteTypePayloadSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  current_version_id: z.string().nullable().optional(),
  archived_at: nullableTimestamp.optional(),
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional(),
  version: noteTypeVersionPayloadSchema.optional(),
  note_type_version: noteTypeVersionPayloadSchema.optional()
});

export const notePayloadSchema = z.object({
  id: z.string().min(1),
  deck_id: z.string().min(1),
  notetype: z.string().min(1),
  version_id: z.string().min(1),
  original_version_id: z.string().min(1).optional(),
  fields: z.record(z.string(), z.string()),
  sort_text: z.string().optional(),
  checksum: integer.optional(),
  status: z.enum(NOTE_STATUSES).optional().default('active'),
  source: z.enum(NOTE_SOURCES).optional().default('ui'),
  source_ref: z.string().nullable().optional(),
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export const noteTagPayloadSchema = z.object({
  note_id: z.string().min(1),
  tag: syncTag,
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export const cardPayloadSchema = z.object({
  id: z.string().min(1),
  suspended: z.boolean(),
  buried_until: nullableTimestamp.optional(),
  updated_at: timestamp,
  device_id: z.string().nullable().optional()
});

// --- review payloads -------------------------------------------------------

export const reviewPayloadSchema = z.object({
  /** Device-created review_log UUID (B 1절); absent only for legacy ops. */
  id: z.uuid().optional(),
  card_id: z.string().min(1),
  rating: integer.min(1).max(4),
  review_time: timestamp,
  duration_ms: integer.min(0).max(60_000).optional().default(0),
  state_before: integer,
  due_before: timestamp,
  last_review_before: nullableTimestamp,
  stability_before: z.number().nullable(),
  stability_fast_before: z.number().nullable(),
  difficulty_before: z.number().nullable(),
  step_before: integer,
  reps_before: integer,
  lapses_before: integer,
  model_version: z.string().optional(),
  weights_version: integer.optional(),
  buried_card_ids: z.array(z.string()).optional().default([])
});

export const resetPayloadSchema = z.object({
  /** Device-created review_log(kind='reset') UUID. */
  id: z.uuid().optional(),
  card_id: z.string().min(1),
  review_time: timestamp.optional()
});

export const undoPayloadSchema = z.object({
  /** Device-created review_undo UUID. */
  id: z.uuid().optional(),
  card_id: z.string().min(1),
  review_id: z.string().min(1).optional(),
  created_at: timestamp.optional()
});

export type SettingsPayload = z.infer<typeof settingsPayloadSchema>;
export type DeckPayload = z.infer<typeof deckPayloadSchema>;
export type NoteTypeVersionPayload = z.infer<typeof noteTypeVersionPayloadSchema>;
export type NoteTypePayload = z.infer<typeof noteTypePayloadSchema>;
export type NotePayload = z.infer<typeof notePayloadSchema>;
export type NoteTagPayload = z.infer<typeof noteTagPayloadSchema>;
export type CardPayload = z.infer<typeof cardPayloadSchema>;
export type ReviewPayload = z.infer<typeof reviewPayloadSchema>;
export type ResetPayload = z.infer<typeof resetPayloadSchema>;
export type UndoPayload = z.infer<typeof undoPayloadSchema>;

// --- delete payloads -------------------------------------------------------

export const deleteNotePayloadSchema = z.object({
  updated_at: timestamp.optional(),
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export const deleteNoteTagPayloadSchema = z.object({
  note_id: z.string().min(1),
  tag: syncTag,
  updated_at: timestamp.optional(),
  deleted_at: nullableTimestamp.optional(),
  device_id: z.string().nullable().optional()
});

export type DeleteNotePayload = z.infer<typeof deleteNotePayloadSchema>;
export type DeleteNoteTagPayload = z.infer<typeof deleteNoteTagPayloadSchema>;

// --- responses -------------------------------------------------------------

export type SyncOpStatus = 'applied' | 'duplicate' | 'conflict_resolved' | 'rejected';

export interface SyncOpResult {
  device_seq: number;
  status: SyncOpStatus;
  reason?: string;
  card_ids?: string[];
  renamed_to?: string;
  clock_skew?: boolean;
}

export interface PushResponse {
  applied_through: number;
  server_time: number;
  results: SyncOpResult[];
}

export type SyncTable =
  | 'settings'
  | 'deck'
  | 'note_type'
  | 'note_type_version'
  | 'note'
  | 'card'
  | 'note_tag'
  | 'review_log'
  | 'review_undo'
  | 'media';

export interface SyncCounts {
  deck: number;
  note: number;
  card: number;
  note_tag: number;
}

export interface PullResponse {
  epoch: string;
  /** Current `server_sync_state.purged_through_seq` (F 4절). */
  purged_through_seq?: number;
  last_backup_at: number | null;
  server_time: number;
  next_since: number;
  has_more: boolean;
  rows: Record<SyncTable, unknown[]>;
  counts?: SyncCounts;
}
