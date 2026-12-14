/**
 * Server SQLite schema (B 3절, I 4절).
 *
 * Derived/manual indexes that Drizzle cannot express are created by the custom
 * migration `drizzle/0001_m0_custom.sql`:
 * - `deck` partial expression unique index
 * - `card` partial unique index for custom templates
 * - `note_fts` FTS5 virtual table (trigram)
 */
import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core';
import type { NoteTypeDefinition } from '../../shared/types.js';

function syncColumns() {
  return {
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'number' }).notNull(),
    deletedAt: integer('deleted_at', { mode: 'number' }),
    deviceId: text('device_id'),
    serverSeq: integer('server_seq', { mode: 'number' }).notNull()
  };
}

export const settings = sqliteTable(
  'settings',
  {
    id: text('id').primaryKey(),
    ...syncColumns(),
    timezone: text('timezone').notNull().default('Asia/Tokyo'),
    dayStartHour: integer('day_start_hour').notNull().default(4),
    theme: text('theme').notNull().default('system'),
    mcpNotesAsDraft: integer('mcp_notes_as_draft', { mode: 'boolean' }).notNull().default(true),
    desiredRetention: real('desired_retention').notNull().default(0.9),
    learningSteps: text('learning_steps').notNull().default('1m 10m'),
    relearningSteps: text('relearning_steps').notNull().default('10m'),
    maximumInterval: integer('maximum_interval').notNull().default(36500),
    enableFuzz: integer('enable_fuzz', { mode: 'boolean' }).notNull().default(true),
    newPerDay: integer('new_per_day').notNull().default(20),
    reviewsPerDay: integer('reviews_per_day').notNull().default(200),
    burySiblings: integer('bury_siblings', { mode: 'boolean' }).notNull().default(true),
    leechThreshold: integer('leech_threshold').notNull().default(8),
    leechAction: text('leech_action').notNull().default('tag_and_suspend'),
    model: text('model').notNull().default('FSRS-7'),
    weights: text('weights', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'`),
    weightsVersion: integer('weights_version').notNull().default(1)
  },
  (table) => [index('settings_server_seq_idx').on(table.serverSeq)]
);

export const deck = sqliteTable(
  'deck',
  {
    id: text('id').primaryKey(),
    ...syncColumns(),
    groupName: text('group_name'),
    name: text('name').notNull(),
    description: text('description').notNull().default('')
  },
  (table) => [
    index('deck_group_name_idx').on(table.groupName),
    index('deck_server_seq_idx').on(table.serverSeq)
  ]
);

export const noteType = sqliteTable(
  'note_type',
  {
    id: text('id').primaryKey(),
    ...syncColumns(),
    name: text('name').notNull(),
    currentVersionId: text('current_version_id'),
    archivedAt: integer('archived_at', { mode: 'number' })
  },
  (table) => [index('note_type_server_seq_idx').on(table.serverSeq)]
);

export const noteTypeVersion = sqliteTable(
  'note_type_version',
  {
    id: text('id').primaryKey(),
    typeId: text('type_id').notNull(),
    parentId: text('parent_id'),
    definition: text('definition', { mode: 'json' }).$type<NoteTypeDefinition>().notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    deviceId: text('device_id'),
    serverSeq: integer('server_seq', { mode: 'number' }).notNull()
  },
  (table) => [
    uniqueIndex('note_type_version_type_id_id_unique').on(table.typeId, table.id),
    index('note_type_version_type_id_idx').on(table.typeId),
    index('note_type_version_server_seq_idx').on(table.serverSeq),
    foreignKey({
      columns: [table.typeId],
      foreignColumns: [noteType.id],
      name: 'note_type_version_type_fk'
    })
  ]
);

export const note = sqliteTable(
  'note',
  {
    id: text('id').primaryKey(),
    ...syncColumns(),
    deckId: text('deck_id').notNull(),
    notetype: text('notetype').notNull(),
    versionId: text('version_id').notNull(),
    fields: text('fields', { mode: 'json' })
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'`),
    sortText: text('sort_text').notNull().default(''),
    checksum: integer('checksum').notNull().default(0),
    status: text('status').notNull().default('active'),
    source: text('source').notNull().default('ui'),
    sourceRef: text('source_ref')
  },
  (table) => [
    index('note_deck_id_idx').on(table.deckId),
    index('note_notetype_checksum_idx').on(table.notetype, table.checksum),
    index('note_status_idx').on(table.status),
    index('note_server_seq_idx').on(table.serverSeq),
    foreignKey({
      columns: [table.deckId],
      foreignColumns: [deck.id],
      name: 'note_deck_fk'
    }),
    foreignKey({
      columns: [table.notetype, table.versionId],
      foreignColumns: [noteTypeVersion.typeId, noteTypeVersion.id],
      name: 'note_note_type_version_fk'
    })
  ]
);

export const noteTag = sqliteTable(
  'note_tag',
  {
    noteId: text('note_id').notNull(),
    tag: text('tag').notNull(),
    ...syncColumns()
  },
  (table) => [
    primaryKey({ columns: [table.noteId, table.tag] }),
    index('note_tag_tag_idx').on(table.tag),
    index('note_tag_server_seq_idx').on(table.serverSeq),
    foreignKey({
      columns: [table.noteId],
      foreignColumns: [note.id],
      name: 'note_tag_note_fk'
    })
  ]
);

export const card = sqliteTable(
  'card',
  {
    id: text('id').primaryKey(),
    ...syncColumns(),
    noteId: text('note_id').notNull(),
    templateId: text('template_id'),
    cardOrd: integer('card_ord').notNull(),
    deckId: text('deck_id').notNull(),
    state: integer('state').notNull().default(0),
    dueAt: integer('due_at').notNull().default(0),
    stability: real('stability'),
    stabilityFast: real('stability_fast'),
    difficulty: real('difficulty'),
    step: integer('step').notNull().default(0),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    lastReviewAt: integer('last_review_at'),
    suspended: integer('suspended', { mode: 'boolean' }).notNull().default(false),
    buriedUntil: integer('buried_until'),
    modelVersion: text('model_version').notNull().default('FSRS-7')
  },
  (table) => [
    index('card_study_queue_idx').on(table.deckId, table.suspended, table.state, table.dueAt),
    index('card_note_id_idx').on(table.noteId),
    index('card_server_seq_idx').on(table.serverSeq),
    foreignKey({
      columns: [table.noteId],
      foreignColumns: [note.id],
      name: 'card_note_fk'
    }),
    foreignKey({
      columns: [table.deckId],
      foreignColumns: [deck.id],
      name: 'card_deck_fk'
    })
  ]
);

export const reviewLog = sqliteTable(
  'review_log',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id').notNull(),
    kind: text('kind').notNull(),
    rating: integer('rating').notNull(),
    reviewTime: integer('review_time').notNull(),
    stateBefore: integer('state_before').notNull(),
    dueBefore: integer('due_before').notNull(),
    lastReviewBefore: integer('last_review_before'),
    stabilityBefore: real('stability_before'),
    stabilityFastBefore: real('stability_fast_before'),
    difficultyBefore: real('difficulty_before'),
    stepBefore: integer('step_before').notNull(),
    repsBefore: integer('reps_before').notNull(),
    lapsesBefore: integer('lapses_before').notNull(),
    durationMs: integer('duration_ms').notNull(),
    deviceId: text('device_id').notNull(),
    deviceSeq: integer('device_seq').notNull(),
    serverSeq: integer('server_seq').notNull(),
    serverReceivedAt: integer('server_received_at').notNull(),
    modelVersion: text('model_version').notNull(),
    weightsVersion: integer('weights_version').notNull(),
    buriedCardIds: text('buried_card_ids', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`)
  },
  (table) => [
    uniqueIndex('review_log_device_seq_unique').on(table.deviceId, table.deviceSeq),
    index('review_log_card_id_review_time_idx').on(table.cardId, table.reviewTime),
    index('review_log_server_seq_idx').on(table.serverSeq)
  ]
);

export const reviewUndo = sqliteTable(
  'review_undo',
  {
    id: text('id').primaryKey(),
    reviewId: text('review_id').notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    deviceId: text('device_id').notNull(),
    deviceSeq: integer('device_seq').notNull(),
    serverSeq: integer('server_seq').notNull()
  },
  (table) => [
    uniqueIndex('review_undo_device_seq_unique').on(table.deviceId, table.deviceSeq),
    index('review_undo_review_id_idx').on(table.reviewId),
    index('review_undo_server_seq_idx').on(table.serverSeq),
    foreignKey({
      columns: [table.reviewId],
      foreignColumns: [reviewLog.id],
      name: 'review_undo_review_fk'
    })
  ]
);

export const media = sqliteTable(
  'media',
  {
    sha256: text('sha256').primaryKey(),
    ...syncColumns(),
    originalFilename: text('original_filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull()
  },
  (table) => [index('media_server_seq_idx').on(table.serverSeq)]
);

export const importJob = sqliteTable('import_job', {
  id: text('id').primaryKey(),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  filename: text('filename').notNull(),
  options: text('options', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  status: text('status').notNull(),
  summary: text('summary', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  errorRows: text('error_rows', { mode: 'json' })
    .$type<unknown[]>()
    .notNull()
    .default(sql`'[]'`)
});

export const device = sqliteTable('device', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  userAgent: text('user_agent'),
  lastSyncAt: integer('last_sync_at', { mode: 'number' }),
  lastServerSeq: integer('last_server_seq').notNull().default(0),
  lastAppliedSeq: integer('last_applied_seq').notNull().default(0),
  clockOffsetMs: integer('clock_offset_ms').notNull().default(0),
  revokedAt: integer('revoked_at', { mode: 'number' })
});

export const schemaRejection = sqliteTable(
  'schema_rejection',
  {
    deviceId: text('device_id').notNull(),
    deviceSeq: integer('device_seq').notNull(),
    noteId: text('note_id'),
    reason: text('reason').notNull(),
    serverVersionId: text('server_version_id'),
    createdAt: integer('created_at', { mode: 'number' }).notNull()
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.deviceSeq] }),
    foreignKey({
      columns: [table.deviceId],
      foreignColumns: [device.id],
      name: 'schema_rejection_device_fk'
    })
  ]
);

export const serverSyncState = sqliteTable('server_sync_state', {
  id: text('id').primaryKey(),
  lastSeq: integer('last_seq').notNull().default(0),
  purgedThroughSeq: integer('purged_through_seq').notNull().default(0),
  epoch: text('epoch').notNull()
});

export const apiToken = sqliteTable(
  'api_token',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    scopes: text('scopes', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }),
    lastUsedAt: integer('last_used_at', { mode: 'number' }),
    revokedAt: integer('revoked_at', { mode: 'number' })
  },
  (table) => [uniqueIndex('api_token_token_hash_unique').on(table.tokenHash)]
);

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    deviceId: text('device_id').notNull(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'number' }).notNull()
  },
  (table) => [
    uniqueIndex('session_token_hash_unique').on(table.tokenHash),
    index('session_device_id_idx').on(table.deviceId),
    foreignKey({
      columns: [table.deviceId],
      foreignColumns: [device.id],
      name: 'session_device_fk'
    })
  ]
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    createdAt: integer('created_at', { mode: 'number' }).notNull(),
    actor: text('actor').notNull(),
    tokenId: text('token_id'),
    action: text('action').notNull(),
    targetIds: text('target_ids', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    summary: text('summary').notNull()
  },
  (table) => [
    index('audit_log_created_at_idx').on(table.createdAt),
    foreignKey({
      columns: [table.tokenId],
      foreignColumns: [apiToken.id],
      name: 'audit_log_token_fk'
    })
  ]
);

export type SettingsRow = typeof settings.$inferSelect;
export type NoteRow = typeof note.$inferSelect;
export type CardRow = typeof card.$inferSelect;
export type ReviewLogRow = typeof reviewLog.$inferSelect;
export type ApiTokenRow = typeof apiToken.$inferSelect;
