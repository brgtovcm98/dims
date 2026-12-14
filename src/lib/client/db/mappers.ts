/** snake_case IndexedDB rows ↔ camelCase `core/study` types (B 3절). */
import type {
  ReviewLogRecord,
  StudyCard,
  StudyDeck,
  StudyNote,
  StudySettings
} from '../../core/study/types.js';
import { SYNC_PROTOCOL } from '../../shared/limits.js';
import type {
  CardRow,
  DeckRow,
  NoteRow,
  ReviewLogRow,
  SettingsRow,
  SyncStateRow
} from './tables.js';

export const INITIAL_SYNC_STATE: SyncStateRow = {
  id: 'singleton',
  device_id: '',
  next_device_seq: 1,
  ack_seq: 0,
  last_server_seq: 0,
  server_epoch: '',
  last_backup_at: null,
  clock_offset_ms: 0,
  protocol: SYNC_PROTOCOL
};

export function toStudySettings(row: SettingsRow): StudySettings {
  return {
    timezone: row.timezone,
    dayStartHour: row.day_start_hour,
    desiredRetention: row.desired_retention,
    learningSteps: row.learning_steps,
    relearningSteps: row.relearning_steps,
    maximumInterval: row.maximum_interval,
    enableFuzz: row.enable_fuzz === 1,
    newPerDay: row.new_per_day,
    reviewsPerDay: row.reviews_per_day,
    burySiblings: row.bury_siblings === 1,
    leechThreshold: row.leech_threshold,
    leechAction: row.leech_action === 'tag_only' ? 'tag_only' : 'tag_and_suspend',
    model: row.model,
    weights: row.weights,
    weightsVersion: row.weights_version,
    updatedAt: row.updated_at
  };
}

export function toStudyCard(row: CardRow): StudyCard {
  return {
    id: row.id,
    noteId: row.note_id,
    deckId: row.deck_id,
    templateId: row.template_id,
    cardOrd: row.card_ord,
    state: row.state as StudyCard['state'],
    dueAt: row.due_at,
    stability: row.stability,
    stabilityFast: row.stability_fast,
    difficulty: row.difficulty,
    step: row.step,
    reps: row.reps,
    lapses: row.lapses,
    lastReviewAt: row.last_review_at,
    suspended: row.suspended === 1,
    buriedUntil: row.buried_until,
    modelVersion: row.model_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at
  };
}

export function toStudyNote(row: NoteRow): StudyNote {
  return {
    id: row.id,
    deckId: row.deck_id,
    versionId: row.version_id,
    status: row.status,
    createdAt: row.created_at,
    deletedAt: row.deleted_at
  };
}

export function toStudyDeck(row: DeckRow): StudyDeck {
  return { id: row.id, groupName: row.group_name, deletedAt: row.deleted_at };
}

export function toReviewLogRecord(row: ReviewLogRow): ReviewLogRecord {
  return {
    id: row.id,
    cardId: row.card_id,
    kind: row.kind as ReviewLogRecord['kind'],
    rating: row.rating,
    reviewTime: row.review_time,
    stateBefore: row.state_before,
    dueBefore: row.due_before,
    lastReviewBefore: row.last_review_before,
    stabilityBefore: row.stability_before,
    stabilityFastBefore: row.stability_fast_before,
    difficultyBefore: row.difficulty_before,
    stepBefore: row.step_before,
    repsBefore: row.reps_before,
    lapsesBefore: row.lapses_before,
    durationMs: row.duration_ms,
    deviceId: row.device_id,
    deviceSeq: row.device_seq,
    serverSeq: row.server_seq,
    serverReceivedAt: row.server_received_at,
    modelVersion: row.model_version,
    weightsVersion: row.weights_version,
    buriedCardIds: row.buried_card_ids
  };
}

/** Card columns a client may overwrite locally (F 5절: never trust client schedule). */
export function cardSchedulePatch(card: StudyCard): Partial<CardRow> {
  return {
    state: card.state,
    due_at: card.dueAt,
    stability: card.stability,
    stability_fast: card.stabilityFast,
    difficulty: card.difficulty,
    step: card.step,
    reps: card.reps,
    lapses: card.lapses,
    last_review_at: card.lastReviewAt,
    suspended: card.suspended ? 1 : 0,
    buried_until: card.buriedUntil,
    model_version: card.modelVersion,
    updated_at: card.updatedAt
  };
}

export function defaultSettingsRow(now: number): SettingsRow {
  return {
    id: 'singleton',
    timezone: 'Asia/Tokyo',
    day_start_hour: 4,
    theme: 'system',
    mcp_notes_as_draft: 1,
    desired_retention: 0.9,
    learning_steps: '1m 10m',
    relearning_steps: '10m',
    maximum_interval: 36500,
    enable_fuzz: 1,
    new_per_day: 20,
    reviews_per_day: 200,
    bury_siblings: 1,
    leech_threshold: 8,
    leech_action: 'tag_and_suspend',
    model: 'FSRS-7',
    weights: [],
    weights_version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  };
}
