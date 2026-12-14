/** Manual suspend and bury actions (C 5·6절). */
import type { OutboxOp, StudyCard } from './types.js';

export function setSuspended(card: StudyCard, suspended: boolean, now: number): StudyCard {
  return { ...card, suspended, updatedAt: now };
}

export function buryCards(input: { cards: StudyCard[]; nextDayStart: number; now: number }): {
  cards: StudyCard[];
  ops: OutboxOp[];
} {
  const cards: StudyCard[] = [];
  const ops: OutboxOp[] = [];

  for (const card of input.cards) {
    if (card.deletedAt !== null) continue;
    cards.push({ ...card, buriedUntil: input.nextDayStart, updatedAt: input.now });
    ops.push({
      kind: 'upsert',
      entity: 'card',
      entityId: card.id,
      payload: { buried_until: input.nextDayStart }
    });
  }

  return { cards, ops };
}
