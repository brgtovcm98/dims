/**
 * IndexedDB row shapes (B 3·6절). Synced tables mirror the server columns with
 * snake_case names; client-only tables are listed in B 6절.
 *
 * `core` uses camelCase `Study*` types. `mappers.ts` converts between the two so
 * the same scheduler/cardgen code runs on both sides.
 */

export interface SyncColumns {
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  device_id: string | null;
  server_seq: number;
}

export interface SettingsRow {
  id: string;
  timezone: string;
  day_start_hour: number;
  theme: string;
  mcp_notes_as_draft: 0 | 1;
  desired_retention: number;
  learning_steps: string;
  relearning_steps: string;
  maximum_interval: number;
  enable_fuzz: 0 | 1;
  new_per_day: number;
  reviews_per_day: number;
  bury_siblings: 0 | 1;
  leech_threshold: number;
  leech_action: string;
  model: string;
  weights: number[];
  weights_version: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  device_id: string | null;
  server_seq: number;
}

export interface DeckRow extends SyncColumns {
  id: string;
  group_name: string | null;
  name: string;
  description: string;
}

export interface NoteTypeRow extends SyncColumns {
  id: string;
  name: string;
  current_version_id: string;
  archived_at: number | null;
}

export interface NoteTypeVersionRow {
  id: string;
  type_id: string;
  parent_id: string | null;
  definition: unknown;
  created_at: number;
  device_id: string | null;
  server_seq: number;
}

export interface NoteRow extends SyncColumns {
  id: string;
  deck_id: string;
  notetype: string;
  version_id: string;
  fields: Record<string, string>;
  sort_text: string;
  checksum: number;
  status: string;
  source: string;
  source_ref: string | null;
}

export interface CardRow extends SyncColumns {
  id: string;
  note_id: string;
  template_id: string | null;
  card_ord: number;
  deck_id: string;
  state: number;
  due_at: number;
  stability: number | null;
  stability_fast: number | null;
  difficulty: number | null;
  step: number;
  reps: number;
  lapses: number;
  last_review_at: number | null;
  suspended: 0 | 1;
  buried_until: number | null;
  model_version: string;
}

export interface NoteTagRow extends SyncColumns {
  note_id: string;
  tag: string;
}

export interface ReviewLogRow {
  id: string;
  card_id: string;
  kind: string;
  rating: number;
  review_time: number;
  state_before: number;
  due_before: number;
  last_review_before: number | null;
  stability_before: number | null;
  stability_fast_before: number | null;
  difficulty_before: number | null;
  step_before: number;
  reps_before: number;
  lapses_before: number;
  duration_ms: number;
  device_id: string;
  device_seq: number;
  server_seq: number;
  server_received_at: number;
  model_version: string;
  weights_version: number;
  buried_card_ids: string[];
}

export interface ReviewUndoRow {
  id: string;
  review_id: string;
  created_at: number;
  device_id: string;
  device_seq: number;
  server_seq: number;
}

export interface MediaRow extends SyncColumns {
  sha256: string;
  original_filename: string;
  mime: string;
  size: number;
}

export type OutboxKind = 'review' | 'undo' | 'reset' | 'upsert' | 'delete';

export type SyncEntity =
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

export interface OutboxRow {
  device_seq: number;
  kind: OutboxKind;
  entity: SyncEntity;
  entity_id: string;
  payload: Record<string, unknown>;
  client_time: number;
}

export interface MediaCacheRow {
  sha256: string;
  mime: string;
  size: number;
  blob: Blob;
  /** 0/1 because IndexedDB keys cannot be booleans. */
  uploaded: 0 | 1;
  upload_error: string | null;
  last_used_at: number;
}

export interface SchemaInboxRow {
  server_seq: number;
  entity: SyncEntity;
  payload: Record<string, unknown>;
}

export interface SchemaConflictRow {
  device_seq: number;
  note_id: string;
  version_id: string | null;
  payload: Record<string, unknown>;
  reason: string;
}

export interface SyncStateRow {
  id: 'singleton';
  device_id: string;
  next_device_seq: number;
  ack_seq: number;
  last_server_seq: number;
  server_epoch: string;
  last_backup_at: number | null;
  clock_offset_ms: number;
  protocol: number;
}

/** Tables copied from the server (F 2절). Recovery clears exactly these. */
export const SYNCED_TABLES = [
  'settings',
  'deck',
  'note_type',
  'note_type_version',
  'note',
  'card',
  'note_tag',
  'review_log',
  'review_undo',
  'media'
] as const;

export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Table names a `localWrite` may touch, plus the outbox itself. */
export type WriteTable = SyncedTable | 'media_cache' | 'schema_inbox' | 'schema_conflict';
