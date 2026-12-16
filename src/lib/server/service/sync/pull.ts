/**
 * Pull protocol (F 4절, I 5절).
 *
 * One read transaction returns up to 2,000 changed rows across all synced
 * tables, ordered by `server_seq` (soft-deleted rows included). A non-zero
 * `since` is rejected with `410` when tombstones were purged or the server was
 * restored from a backup (epoch changed). Subsequent pages of a full pull that
 * started at `since=0` pass the first page's `purged_through_seq` back as
 * `full_purge_seq`; a matching watermark is allowed, but a purge advancing
 * mid-pull changes it and forces a restart. Active-row counts for the client's
 * mismatch check are counted in the same transaction on the last page.
 */
import { count, eq, gt, isNull } from 'drizzle-orm';
import { DomainError } from '../errors.js';
import { SYNC_PULL_MAX_ROWS, SYNC_PROTOCOL } from '../../../shared/limits.js';
import type {
  PullQuery,
  PullResponse,
  SyncCounts,
  SyncTable
} from '../../../shared/schema/sync.js';
import {
  card,
  deck,
  device,
  media,
  note,
  noteTag,
  noteType,
  noteTypeVersion,
  reviewLog,
  reviewUndo,
  serverSyncState,
  settings
} from '../../db/schema.js';
import { SERVER_SYNC_STATE_ID } from '../../db/seq.js';
import type { SyncContext } from './types.js';
import type { SyncExecutor } from './cascade.js';

export interface PullContext extends SyncContext {
  /** Last backup mtime, read outside the DB transaction (C8 warning banner). */
  lastBackupAt: number | null;
}

type Wire = Record<string, unknown>;

function syncColumns(row: {
  createdAt?: number;
  updatedAt?: number;
  deletedAt?: number | null;
  deviceId?: string | null;
  serverSeq: number;
}): Wire {
  const out: Wire = {};
  if (row.createdAt !== undefined) out.created_at = row.createdAt;
  if (row.updatedAt !== undefined) out.updated_at = row.updatedAt;
  if ('deletedAt' in row) out.deleted_at = row.deletedAt ?? null;
  out.device_id = row.deviceId ?? null;
  out.server_seq = row.serverSeq;
  return out;
}

function toWireSettings(row: typeof settings.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    timezone: row.timezone,
    day_start_hour: row.dayStartHour,
    theme: row.theme,
    mcp_notes_as_draft: row.mcpNotesAsDraft,
    desired_retention: row.desiredRetention,
    learning_steps: row.learningSteps,
    relearning_steps: row.relearningSteps,
    maximum_interval: row.maximumInterval,
    enable_fuzz: row.enableFuzz,
    new_per_day: row.newPerDay,
    reviews_per_day: row.reviewsPerDay,
    bury_siblings: row.burySiblings,
    leech_threshold: row.leechThreshold,
    leech_action: row.leechAction,
    model: row.model,
    weights: row.weights,
    weights_version: row.weightsVersion
  };
}

function toWireDeck(row: typeof deck.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    group_name: row.groupName,
    name: row.name,
    description: row.description
  };
}

function toWireNoteType(row: typeof noteType.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    name: row.name,
    current_version_id: row.currentVersionId,
    archived_at: row.archivedAt
  };
}

function toWireNoteTypeVersion(row: typeof noteTypeVersion.$inferSelect): Wire {
  return {
    id: row.id,
    type_id: row.typeId,
    parent_id: row.parentId,
    definition: row.definition,
    created_at: row.createdAt,
    device_id: row.deviceId,
    server_seq: row.serverSeq
  };
}

function toWireNote(row: typeof note.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    deck_id: row.deckId,
    notetype: row.notetype,
    version_id: row.versionId,
    fields: row.fields,
    sort_text: row.sortText,
    checksum: row.checksum,
    status: row.status,
    source: row.source,
    source_ref: row.sourceRef
  };
}

function toWireCard(row: typeof card.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    note_id: row.noteId,
    template_id: row.templateId,
    card_ord: row.cardOrd,
    deck_id: row.deckId,
    state: row.state,
    due_at: row.dueAt,
    stability: row.stability,
    stability_fast: row.stabilityFast,
    difficulty: row.difficulty,
    step: row.step,
    reps: row.reps,
    lapses: row.lapses,
    last_review_at: row.lastReviewAt,
    suspended: row.suspended,
    buried_until: row.buriedUntil,
    model_version: row.modelVersion
  };
}

function toWireNoteTag(row: typeof noteTag.$inferSelect): Wire {
  return {
    note_id: row.noteId,
    tag: row.tag,
    ...syncColumns(row)
  };
}

function toWireReviewLog(row: typeof reviewLog.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    device_seq: row.deviceSeq,
    card_id: row.cardId,
    kind: row.kind,
    rating: row.rating,
    review_time: row.reviewTime,
    state_before: row.stateBefore,
    due_before: row.dueBefore,
    last_review_before: row.lastReviewBefore,
    stability_before: row.stabilityBefore,
    stability_fast_before: row.stabilityFastBefore,
    difficulty_before: row.difficultyBefore,
    step_before: row.stepBefore,
    reps_before: row.repsBefore,
    lapses_before: row.lapsesBefore,
    duration_ms: row.durationMs,
    server_received_at: row.serverReceivedAt,
    model_version: row.modelVersion,
    weights_version: row.weightsVersion,
    buried_card_ids: row.buriedCardIds
  };
}

function toWireReviewUndo(row: typeof reviewUndo.$inferSelect): Wire {
  return {
    id: row.id,
    ...syncColumns(row),
    device_seq: row.deviceSeq,
    review_id: row.reviewId
  };
}

function toWireMedia(row: typeof media.$inferSelect): Wire {
  return {
    sha256: row.sha256,
    ...syncColumns(row),
    original_filename: row.originalFilename,
    mime: row.mime,
    size: row.size
  };
}

interface ChangedRow {
  table: SyncTable;
  serverSeq: number;
  row: Wire;
}

function activeCounts(tx: SyncExecutor): SyncCounts {
  const value = (result: { value: number } | undefined) => result?.value ?? 0;
  return {
    deck: value(tx.select({ value: count() }).from(deck).where(isNull(deck.deletedAt)).get()),
    note: value(tx.select({ value: count() }).from(note).where(isNull(note.deletedAt)).get()),
    card: value(tx.select({ value: count() }).from(card).where(isNull(card.deletedAt)).get()),
    note_tag: value(
      tx.select({ value: count() }).from(noteTag).where(isNull(noteTag.deletedAt)).get()
    )
  };
}

export function pullSync(ctx: PullContext, query: PullQuery): PullResponse {
  if (query.protocol !== SYNC_PROTOCOL) {
    throw new DomainError('upgrade_required', 'Sync protocol mismatch', {
      expected: SYNC_PROTOCOL,
      received: query.protocol
    });
  }

  const state = ctx.db
    .select()
    .from(serverSyncState)
    .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
    .get();
  if (!state) {
    throw new Error('server_sync_state is not initialized');
  }

  if (query.since !== 0) {
    if (query.epoch !== undefined && query.epoch !== state.epoch) {
      throw new DomainError('gone', 'Server epoch changed', { epoch: state.epoch });
    }
    if (query.since < state.purgedThroughSeq && query.full_purge_seq !== state.purgedThroughSeq) {
      throw new DomainError('gone', 'Requested cursor is older than purged tombstones', {
        purged_through_seq: state.purgedThroughSeq
      });
    }
  }

  return ctx.db.transaction((tx) => {
    const limit = SYNC_PULL_MAX_ROWS + 1;
    const changed: ChangedRow[] = [];

    const collect = <T>(
      table: SyncTable,
      rows: T[],
      seqOf: (row: T) => number,
      toWire: (row: T) => Wire
    ) => {
      for (const row of rows) {
        changed.push({ table, serverSeq: seqOf(row), row: toWire(row) });
      }
    };

    collect(
      'settings',
      tx
        .select()
        .from(settings)
        .where(gt(settings.serverSeq, query.since))
        .orderBy(settings.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireSettings
    );
    collect(
      'deck',
      tx
        .select()
        .from(deck)
        .where(gt(deck.serverSeq, query.since))
        .orderBy(deck.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireDeck
    );
    collect(
      'note_type',
      tx
        .select()
        .from(noteType)
        .where(gt(noteType.serverSeq, query.since))
        .orderBy(noteType.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireNoteType
    );
    collect(
      'note_type_version',
      tx
        .select()
        .from(noteTypeVersion)
        .where(gt(noteTypeVersion.serverSeq, query.since))
        .orderBy(noteTypeVersion.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireNoteTypeVersion
    );
    collect(
      'note',
      tx
        .select()
        .from(note)
        .where(gt(note.serverSeq, query.since))
        .orderBy(note.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireNote
    );
    collect(
      'card',
      tx
        .select()
        .from(card)
        .where(gt(card.serverSeq, query.since))
        .orderBy(card.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireCard
    );
    collect(
      'note_tag',
      tx
        .select()
        .from(noteTag)
        .where(gt(noteTag.serverSeq, query.since))
        .orderBy(noteTag.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireNoteTag
    );
    collect(
      'review_log',
      tx
        .select()
        .from(reviewLog)
        .where(gt(reviewLog.serverSeq, query.since))
        .orderBy(reviewLog.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireReviewLog
    );
    collect(
      'review_undo',
      tx
        .select()
        .from(reviewUndo)
        .where(gt(reviewUndo.serverSeq, query.since))
        .orderBy(reviewUndo.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireReviewUndo
    );
    collect(
      'media',
      tx
        .select()
        .from(media)
        .where(gt(media.serverSeq, query.since))
        .orderBy(media.serverSeq)
        .limit(limit)
        .all(),
      (row) => row.serverSeq,
      toWireMedia
    );

    changed.sort((left, right) => left.serverSeq - right.serverSeq);
    const hasMore = changed.length > SYNC_PULL_MAX_ROWS;
    const page = hasMore ? changed.slice(0, SYNC_PULL_MAX_ROWS) : changed;

    const rows = {
      settings: [],
      deck: [],
      note_type: [],
      note_type_version: [],
      note: [],
      card: [],
      note_tag: [],
      review_log: [],
      review_undo: [],
      media: []
    } as Record<SyncTable, unknown[]>;

    for (const entry of page) {
      rows[entry.table].push(entry.row);
    }

    const pageLastSeq = page.length > 0 ? page[page.length - 1].serverSeq : query.since;
    const nextSince = hasMore ? pageLastSeq : Math.max(pageLastSeq, state.purgedThroughSeq);
    tx.update(device).set({ lastServerSeq: nextSince }).where(eq(device.id, ctx.deviceId)).run();
    const counts = query.counts && !hasMore ? activeCounts(tx) : undefined;

    return {
      epoch: state.epoch,
      purged_through_seq: state.purgedThroughSeq,
      last_backup_at: ctx.lastBackupAt,
      server_time: ctx.now,
      next_since: nextSince,
      has_more: hasMore,
      rows,
      ...(counts === undefined ? {} : { counts })
    };
  });
}
