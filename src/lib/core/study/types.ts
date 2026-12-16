/**
 * Pure study/queue types shared by server and browser (C 문서).
 * Kept in core so the same logic runs against SQLite rows and IndexedDB rows.
 */

export type CardStateValue = 0 | 1 | 2 | 3;

export interface StudySettings {
  timezone: string;
  dayStartHour: number;
  desiredRetention: number;
  learningSteps: string;
  relearningSteps: string;
  maximumInterval: number;
  enableFuzz: boolean;
  newPerDay: number;
  reviewsPerDay: number;
  burySiblings: boolean;
  leechThreshold: number;
  leechAction: 'tag_and_suspend' | 'tag_only';
  model: string;
  weights: number[];
  weightsVersion: number;
  updatedAt: number;
}

export interface StudyCard {
  id: string;
  noteId: string;
  deckId: string;
  templateId: string | null;
  cardOrd: number;
  state: CardStateValue;
  dueAt: number;
  stability: number | null;
  stabilityFast: number | null;
  difficulty: number | null;
  step: number;
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
  suspended: boolean;
  buriedUntil: number | null;
  modelVersion: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface StudyNote {
  id: string;
  deckId: string;
  versionId: string;
  status: string;
  createdAt: number;
  deletedAt: number | null;
}

/** Fields `core/queue` reads from a card/note (server batch passes only these). */
export type QueueCardInput = Pick<
  StudyCard,
  | 'id'
  | 'noteId'
  | 'deckId'
  | 'cardOrd'
  | 'state'
  | 'dueAt'
  | 'step'
  | 'suspended'
  | 'buriedUntil'
  | 'deletedAt'
>;

export type QueueNoteInput = Pick<StudyNote, 'id' | 'deckId' | 'status' | 'deletedAt'>;

export interface StudyDeck {
  id: string;
  groupName: string | null;
  deletedAt: number | null;
}

export type ReviewKind = 'review' | 'reset';

export interface ReviewLogSeed {
  cardId: string;
  kind: ReviewKind;
  rating: number;
  reviewTime: number;
  stateBefore: number;
  dueBefore: number;
  lastReviewBefore: number | null;
  stabilityBefore: number | null;
  stabilityFastBefore: number | null;
  difficultyBefore: number | null;
  stepBefore: number;
  repsBefore: number;
  lapsesBefore: number;
  durationMs: number;
  modelVersion: string;
  weightsVersion: number;
  buriedCardIds: string[];
}

export interface ReviewLogRecord extends ReviewLogSeed {
  id: string;
  deviceId: string;
  deviceSeq: number;
  serverSeq: number;
  serverReceivedAt: number;
}

export interface ReviewUndoRecord {
  id: string;
  reviewId: string;
  createdAt: number;
  deviceId: string;
  deviceSeq: number;
  serverSeq: number;
}

/** Outbox operations a client appends in the same local transaction (F 3절). */
export type OutboxOp =
  | {
      kind: 'upsert';
      entity: 'card';
      entityId: string;
      payload: Record<string, unknown>;
    }
  | {
      kind: 'upsert';
      entity: 'note_tag';
      entityId: string;
      payload: Record<string, unknown>;
    };
