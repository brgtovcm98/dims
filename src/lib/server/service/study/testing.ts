import { eq } from 'drizzle-orm';
import { State } from 'ts-fsrs';
import type { AppDatabase } from '../../db/client.js';
import { card, deck, note, reviewLog, settings } from '../../db/schema.js';

export const TEST_NOW = Date.parse('2026-01-01T10:00:00.000Z');
export const TEST_LATER = TEST_NOW + 10 * 60_000;

let sequence = 100;

export function nextTestSeq(): number {
  sequence += 1;
  return sequence;
}

export function configureSettings(
  db: AppDatabase,
  overrides: Partial<typeof settings.$inferInsert> = {}
): void {
  db.update(settings)
    .set({
      timezone: 'UTC',
      dayStartHour: 4,
      desiredRetention: 0.9,
      learningSteps: '1m 10m',
      relearningSteps: '10m',
      maximumInterval: 36500,
      enableFuzz: false,
      newPerDay: 20,
      reviewsPerDay: 200,
      burySiblings: true,
      leechThreshold: 8,
      leechAction: 'tag_and_suspend',
      updatedAt: TEST_NOW,
      ...overrides
    })
    .where(eq(settings.id, 'singleton'))
    .run();
}

export function insertDeck(
  db: AppDatabase,
  input: { id: string; groupName?: string | null } = { id: 'deck-1' }
): void {
  db.insert(deck)
    .values({
      id: input.id,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
      deletedAt: null,
      deviceId: null,
      serverSeq: nextTestSeq(),
      groupName: input.groupName ?? null,
      name: input.id,
      description: ''
    })
    .run();
}

export function insertNote(
  db: AppDatabase,
  input: { id: string; deckId: string; status?: string } = {
    id: 'note-1',
    deckId: 'deck-1'
  }
): void {
  db.insert(note)
    .values({
      id: input.id,
      createdAt: TEST_NOW,
      updatedAt: TEST_NOW,
      deletedAt: null,
      deviceId: null,
      serverSeq: nextTestSeq(),
      deckId: input.deckId,
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'front', back: 'back' },
      sortText: 'front',
      checksum: 1,
      status: input.status ?? 'active',
      source: 'ui',
      sourceRef: null
    })
    .run();
}

export function insertCard(
  db: AppDatabase,
  input: {
    id: string;
    noteId: string;
    deckId: string;
    state?: number;
    dueAt?: number;
    stability?: number | null;
    stabilityFast?: number | null;
    difficulty?: number | null;
    step?: number;
    reps?: number;
    lapses?: number;
    lastReviewAt?: number | null;
    suspended?: boolean;
    buriedUntil?: number | null;
    cardOrd?: number;
    templateId?: string | null;
  }
): void {
  db.insert(card)
    .values({
      id: input.id,
      createdAt: TEST_NOW - 86_400_000,
      updatedAt: TEST_NOW - 86_400_000,
      deletedAt: null,
      deviceId: null,
      serverSeq: nextTestSeq(),
      noteId: input.noteId,
      templateId: input.templateId ?? null,
      cardOrd: input.cardOrd ?? 0,
      deckId: input.deckId,
      state: input.state ?? State.New,
      dueAt: input.dueAt ?? TEST_NOW,
      stability: input.stability ?? null,
      stabilityFast: input.stabilityFast ?? null,
      difficulty: input.difficulty ?? null,
      step: input.step ?? 0,
      reps: input.reps ?? 0,
      lapses: input.lapses ?? 0,
      lastReviewAt: input.lastReviewAt ?? null,
      suspended: input.suspended ?? false,
      buriedUntil: input.buriedUntil ?? null,
      modelVersion: 'FSRS-7'
    })
    .run();
}

export function insertReviewLog(
  db: AppDatabase,
  input: {
    id: string;
    cardId: string;
    reviewTime: number;
    stateBefore?: number;
    rating?: number;
    kind?: 'review' | 'reset';
  }
): void {
  const sequenceValue = nextTestSeq();
  db.insert(reviewLog)
    .values({
      id: input.id,
      cardId: input.cardId,
      kind: input.kind ?? 'review',
      rating: input.rating ?? 3,
      reviewTime: input.reviewTime,
      stateBefore: input.stateBefore ?? State.Review,
      dueBefore: input.reviewTime,
      lastReviewBefore: null,
      stabilityBefore: null,
      stabilityFastBefore: null,
      difficultyBefore: null,
      stepBefore: 0,
      repsBefore: 0,
      lapsesBefore: 0,
      durationMs: 1_000,
      deviceId: `device-${sequenceValue}`,
      deviceSeq: sequenceValue,
      serverSeq: sequenceValue,
      serverReceivedAt: input.reviewTime,
      modelVersion: 'FSRS-7',
      weightsVersion: 1,
      buriedCardIds: []
    })
    .run();
}
