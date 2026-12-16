/** Today's study queue (C 4절). */
import { State } from 'ts-fsrs';
import { dayEnd, dayStart, nextDayStart } from '../time/day.js';
import type { QueueCardInput, QueueNoteInput, StudyDeck, StudySettings } from '../study/types.js';
import { cardStepMinutes, computeDailyLimits } from './counts.js';
import { mixNew, sortReviewsByDue } from './mix.js';

export type QueueTarget = { deckId: string } | { groupName: string };

export interface QueueLog {
  cardId: string;
  kind: string;
  stateBefore: number;
}

export interface QueueInput {
  cards: QueueCardInput[];
  notes: QueueNoteInput[];
  decks: StudyDeck[];
  settings: StudySettings;
  logsToday: QueueLog[];
  now: number;
  seed: number;
  target: QueueTarget;
}

export interface QueueResult {
  cardIds: string[];
  counts: {
    learningToday: number;
    dayLearning: number;
    reviews: number;
    new: number;
  };
  /** Eligible Review-state cards due before today's end, before daily limits (C 4절 C9). */
  dueReviews: number;
  remaining: {
    new: number;
    reviews: number;
  };
  limitReached: {
    new: boolean;
    reviews: boolean;
  };
}

const EARLY_LEARNING_WINDOW_MS = 20 * 60 * 1000;

export interface QueueBatchTarget {
  cards: QueueCardInput[];
  notes: QueueNoteInput[];
  decks: StudyDeck[];
  target: QueueTarget;
}

export interface QueueBatchInput {
  settings: StudySettings;
  logsToday: QueueLog[];
  now: number;
  seed: number;
  targets: QueueBatchTarget[];
}

export function buildQueue(input: QueueInput): QueueResult {
  const end = dayEnd(input.now, input.settings.timezone, input.settings.dayStartHour);
  const limits = computeDailyLimits({ settings: input.settings, logsToday: input.logsToday });
  return buildQueueWith(input, end, limits);
}

/**
 * Builds several targets that share settings/now/logs (the home screen needs
 * every deck and group). The day boundary and daily limits are computed once,
 * and each target receives only its own index-filtered cards and notes.
 */
export function buildQueues(input: QueueBatchInput): QueueResult[] {
  const end = dayEnd(input.now, input.settings.timezone, input.settings.dayStartHour);
  const limits = computeDailyLimits({ settings: input.settings, logsToday: input.logsToday });
  return input.targets.map((target) =>
    buildQueueWith(
      {
        ...target,
        settings: input.settings,
        logsToday: input.logsToday,
        now: input.now,
        seed: input.seed
      },
      end,
      limits
    )
  );
}

function buildQueueWith(
  input: QueueInput,
  end: number,
  limits: ReturnType<typeof computeDailyLimits>
): QueueResult {
  const { settings, now } = input;

  const activeDecks = new Map(
    input.decks
      .filter((deck) => {
        if (deck.deletedAt !== null) return false;
        return 'deckId' in input.target
          ? deck.id === input.target.deckId
          : deck.groupName === input.target.groupName;
      })
      .map((deck) => [deck.id, deck])
  );

  const notes = new Map(
    input.notes
      .filter(
        (note) =>
          note.deletedAt === null && note.status === 'active' && activeDecks.has(note.deckId)
      )
      .map((note) => [note.id, note])
  );

  const eligible = input.cards.filter((card) => {
    if (card.deletedAt !== null || card.suspended) return false;
    if (card.buriedUntil !== null && card.buriedUntil > now) return false;
    if (!activeDecks.has(card.deckId)) return false;
    return notes.has(card.noteId);
  });

  const todayLearning: QueueCardInput[] = [];
  const dayLearning: QueueCardInput[] = [];
  const reviews: QueueCardInput[] = [];
  const newCards: QueueCardInput[] = [];
  const earlyLearning: QueueCardInput[] = [];

  for (const card of eligible) {
    if (card.state === State.New) {
      newCards.push(card);
      continue;
    }

    if (card.state === State.Learning || card.state === State.Relearning) {
      const stepMinutes = cardStepMinutes(card, settings);
      if (stepMinutes < 24 * 60) {
        if (card.dueAt <= now) {
          todayLearning.push(card);
        } else if (card.dueAt <= now + EARLY_LEARNING_WINDOW_MS) {
          earlyLearning.push(card);
        }
      } else if (card.dueAt < end) {
        dayLearning.push(card);
      }
      continue;
    }

    if (card.state === State.Review && card.dueAt < end) {
      reviews.push(card);
    }
  }

  todayLearning.sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  earlyLearning.sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));

  const dayStartOf = (dueAt: number) => dayStart(dueAt, settings.timezone, settings.dayStartHour);
  const nextDayStartOf = (dueAt: number) =>
    nextDayStart(dueAt, settings.timezone, settings.dayStartHour);
  const reviewPool = sortReviewsByDue(
    [...dayLearning, ...reviews],
    input.seed,
    dayStartOf,
    nextDayStartOf
  );
  newCards.sort(
    (a, b) => a.noteId.localeCompare(b.noteId) || a.cardOrd - b.cardOrd || a.id.localeCompare(b.id)
  );

  const reviewShown = reviewPool.slice(0, limits.reviewRemaining);
  const newCapacity = Math.min(
    limits.newRemaining,
    Math.max(0, limits.reviewRemaining - reviewShown.length)
  );
  const newShown = newCards.slice(0, newCapacity);

  let ordered: QueueCardInput[] = [...todayLearning, ...mixNew(reviewShown, newShown)];

  // Nothing else is available: show today-learning cards up to 20 minutes early.
  if (ordered.length === 0 && earlyLearning.length > 0) {
    ordered = [...earlyLearning];
  }

  const shownReviewIds = new Set(reviewShown.map((card) => card.id));
  const shownNewIds = new Set(newShown.map((card) => card.id));
  const reviewIds = new Set(reviews.map((card) => card.id));
  let dayLearningShown = 0;
  for (const card of reviewShown) {
    if (!reviewIds.has(card.id)) dayLearningShown += 1;
  }

  return {
    cardIds: ordered.map((card) => card.id),
    counts: {
      learningToday: todayLearning.length,
      dayLearning: dayLearningShown,
      reviews: reviewShown.length - dayLearningShown,
      new: newShown.length
    },
    dueReviews: reviews.length,
    remaining: {
      new: Math.max(0, limits.newRemaining - shownNewIds.size),
      reviews: Math.max(0, limits.reviewRemaining - shownReviewIds.size - shownNewIds.size)
    },
    limitReached: {
      new: limits.newRemaining === 0 || newShown.length >= limits.newRemaining,
      reviews:
        limits.reviewRemaining === 0 ||
        reviewShown.length + newShown.length >= limits.reviewRemaining
    }
  };
}

export { dayEnd };
