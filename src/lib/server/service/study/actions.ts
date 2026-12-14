import { eq } from 'drizzle-orm';
import { buryCards, setSuspended } from '../../../core/study/card-actions.js';
import { nextDayStart } from '../../../core/time/day.js';
import type { StudyCard } from '../../../core/study/types.js';
import { nextServerSeq } from '../../db/seq.js';
import { card, settings } from '../../db/schema.js';
import { toStudyCard, toStudySettings, type StudyContext } from './mappers.js';

export function setCardSuspended(
  ctx: StudyContext,
  input: { cardId: string; suspended: boolean }
): StudyCard {
  return ctx.db.transaction((tx) => {
    const cardRow = tx.select().from(card).where(eq(card.id, input.cardId)).get();
    if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

    const updated = setSuspended(toStudyCard(cardRow), input.suspended, ctx.now);
    const seq = nextServerSeq(tx);
    tx.update(card)
      .set({
        suspended: updated.suspended,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId,
        serverSeq: seq
      })
      .where(eq(card.id, updated.id))
      .run();

    return updated;
  });
}

export function buryStudyCards(
  ctx: StudyContext,
  input: { cardId: string; allSiblings: boolean }
): StudyCard[] {
  return ctx.db.transaction((tx) => {
    const settingsRow = tx.select().from(settings).get();
    if (!settingsRow) throw new Error('settings row is missing');
    const studySettings = toStudySettings(settingsRow);

    const cardRow = tx.select().from(card).where(eq(card.id, input.cardId)).get();
    if (!cardRow) throw new Error(`card not found: ${input.cardId}`);

    const rows = input.allSiblings
      ? tx.select().from(card).where(eq(card.noteId, cardRow.noteId)).all()
      : [cardRow];

    const plan = buryCards({
      cards: rows.map(toStudyCard),
      nextDayStart: nextDayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour),
      now: ctx.now
    });

    for (const buried of plan.cards) {
      const seq = nextServerSeq(tx);
      tx.update(card)
        .set({
          buriedUntil: buried.buriedUntil,
          updatedAt: ctx.now,
          deviceId: ctx.deviceId,
          serverSeq: seq
        })
        .where(eq(card.id, buried.id))
        .run();
    }

    return plan.cards;
  });
}
