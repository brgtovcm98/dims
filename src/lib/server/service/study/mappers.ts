import type { AppDatabase } from '../../db/client.js';
import type { CardRow, NoteRow, ReviewLogRow, SettingsRow } from '../../db/schema.js';
import { deck } from '../../db/schema.js';
import type {
  ReviewLogRecord,
  StudyCard,
  StudyDeck,
  StudyNote,
  StudySettings
} from '../../../core/study/types.js';

type DeckRow = typeof deck.$inferSelect;

export interface StudyContext {
  db: AppDatabase;
  now: number;
  deviceId: string;
  deviceSeq: number;
}

export function toStudySettings(row: SettingsRow): StudySettings {
  return {
    timezone: row.timezone,
    dayStartHour: row.dayStartHour,
    desiredRetention: row.desiredRetention,
    learningSteps: row.learningSteps,
    relearningSteps: row.relearningSteps,
    maximumInterval: row.maximumInterval,
    enableFuzz: row.enableFuzz,
    newPerDay: row.newPerDay,
    reviewsPerDay: row.reviewsPerDay,
    burySiblings: row.burySiblings,
    leechThreshold: row.leechThreshold,
    leechAction: row.leechAction === 'tag_only' ? 'tag_only' : 'tag_and_suspend',
    model: row.model,
    weights: row.weights,
    weightsVersion: row.weightsVersion,
    updatedAt: row.updatedAt
  };
}

export function toStudyCard(row: CardRow): StudyCard {
  return {
    id: row.id,
    noteId: row.noteId,
    deckId: row.deckId,
    templateId: row.templateId,
    cardOrd: row.cardOrd,
    state: row.state as StudyCard['state'],
    dueAt: row.dueAt,
    stability: row.stability,
    stabilityFast: row.stabilityFast,
    difficulty: row.difficulty,
    step: row.step,
    reps: row.reps,
    lapses: row.lapses,
    lastReviewAt: row.lastReviewAt,
    suspended: row.suspended,
    buriedUntil: row.buriedUntil,
    modelVersion: row.modelVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt
  };
}

export function toStudyNote(row: NoteRow): StudyNote {
  return {
    id: row.id,
    deckId: row.deckId,
    versionId: row.versionId,
    status: row.status,
    createdAt: row.createdAt,
    deletedAt: row.deletedAt
  };
}

export function toStudyDeck(row: DeckRow): StudyDeck {
  return {
    id: row.id,
    groupName: row.groupName,
    deletedAt: row.deletedAt
  };
}

export function toReviewLogRecord(row: ReviewLogRow): ReviewLogRecord {
  return {
    id: row.id,
    cardId: row.cardId,
    kind: row.kind as ReviewLogRecord['kind'],
    rating: row.rating,
    reviewTime: row.reviewTime,
    stateBefore: row.stateBefore,
    dueBefore: row.dueBefore,
    lastReviewBefore: row.lastReviewBefore,
    stabilityBefore: row.stabilityBefore,
    stabilityFastBefore: row.stabilityFastBefore,
    difficultyBefore: row.difficultyBefore,
    stepBefore: row.stepBefore,
    repsBefore: row.repsBefore,
    lapsesBefore: row.lapsesBefore,
    durationMs: row.durationMs,
    deviceId: row.deviceId,
    deviceSeq: row.deviceSeq,
    serverSeq: row.serverSeq,
    serverReceivedAt: row.serverReceivedAt,
    modelVersion: row.modelVersion,
    weightsVersion: row.weightsVersion,
    buriedCardIds: row.buriedCardIds
  };
}
