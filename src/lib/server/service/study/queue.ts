import { and, eq, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { buildQueue, type QueueResult, type QueueTarget } from '../../../core/queue/build.js';
import { dayStart, nextDayStart } from '../../../core/time/day.js';
import { card, deck, note, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import {
  toStudyCard,
  toStudyDeck,
  toStudyNote,
  toStudySettings,
  type StudyContext
} from './mappers.js';

/**
 * Today's queue for one deck or group (C 4절, I 3절).
 *
 * Cards are narrowed by the `(deck_id, suspended, state, due_at)` index and
 * joined to active notes before `core/queue` runs, so an unrelated deck never
 * contributes rows to the scan even with 50k cards.
 */
export function getQueue(ctx: StudyContext, target: QueueTarget): QueueResult {
  const settingsRow = ctx.db.select().from(settings).get();
  if (!settingsRow) {
    throw new Error('settings row is missing');
  }

  const studySettings = toStudySettings(settingsRow);
  const start = dayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);
  const end = nextDayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);

  const logsToday = ctx.db
    .select({
      id: reviewLog.id,
      cardId: reviewLog.cardId,
      kind: reviewLog.kind,
      stateBefore: reviewLog.stateBefore
    })
    .from(reviewLog)
    .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
    .all();

  const undone = new Set(
    ctx.db
      .select({ id: reviewLog.id })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
      .all()
      .map((row) => row.id)
  );

  const targetDecks =
    'deckId' in target
      ? ctx.db
          .select()
          .from(deck)
          .where(and(eq(deck.id, target.deckId), isNull(deck.deletedAt)))
          .all()
      : ctx.db
          .select()
          .from(deck)
          .where(and(eq(deck.groupName, target.groupName), isNull(deck.deletedAt)))
          .all();

  const deckIds = targetDecks.map((row) => row.id);
  const joined =
    deckIds.length === 0
      ? []
      : ctx.db
          .select({ card, note })
          .from(card)
          .innerJoin(note, eq(card.noteId, note.id))
          .where(
            and(
              inArray(card.deckId, deckIds),
              eq(card.suspended, false),
              isNull(card.deletedAt),
              isNull(note.deletedAt),
              eq(note.status, 'active'),
              or(isNull(card.buriedUntil), lte(card.buriedUntil, ctx.now))
            )
          )
          .all();

  const notes = new Map(joined.map((row) => [row.note.id, toStudyNote(row.note)]));

  return buildQueue({
    cards: joined.map((row) => toStudyCard(row.card)),
    notes: [...notes.values()],
    decks: targetDecks.map(toStudyDeck),
    settings: studySettings,
    logsToday: logsToday.filter((log) => !undone.has(log.id)),
    now: ctx.now,
    seed: ctx.now,
    target
  });
}
