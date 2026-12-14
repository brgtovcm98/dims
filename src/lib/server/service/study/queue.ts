import { and, eq, gte, lt } from 'drizzle-orm';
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

  return buildQueue({
    cards: ctx.db.select().from(card).all().map(toStudyCard),
    notes: ctx.db.select().from(note).all().map(toStudyNote),
    decks: ctx.db.select().from(deck).all().map(toStudyDeck),
    settings: studySettings,
    logsToday: logsToday.filter((log) => !undone.has(log.id)),
    now: ctx.now,
    seed: ctx.now,
    target
  });
}
