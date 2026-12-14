/** Manual card suspend/bury actions (C 5절, J 5절). */
import { buryCards, setSuspended } from '../../../core/study/card-actions.js';
import { nextDayStart } from '../../../core/time/day.js';
import { toStudyCard, toStudySettings } from '../../db/mappers.js';
import type { ClientStore } from '../context.js';

/**
 * Card upsert wire payload (F 3절: only `suspended`/`buried_until` are
 * mutable client columns, but the server schema also requires `id` and
 * `updated_at` for the row-level LWW check).
 */
function cardUpsertPayload(input: {
  id: string;
  suspended: boolean;
  buriedUntil: number | null;
  now: number;
}): Record<string, unknown> {
  return {
    id: input.id,
    suspended: input.suspended,
    buried_until: input.buriedUntil,
    updated_at: input.now
  };
}

export async function setCardSuspendedLocally(
  store: ClientStore,
  input: { cardId: string; suspended: boolean; now?: number }
): Promise<void> {
  const now = input.now ?? store.now();
  const row = await store.db.card.get(input.cardId);
  if (!row) throw new Error(`card not found: ${input.cardId}`);

  const updated = setSuspended(toStudyCard(row), input.suspended, now);

  await store.write(['card'], async (write) => {
    await write.put('card', {
      ...row,
      suspended: updated.suspended ? 1 : 0,
      updated_at: now
    });
    await write.outbox(
      'upsert',
      'card',
      row.id,
      cardUpsertPayload({
        id: row.id,
        suspended: updated.suspended,
        buriedUntil: updated.buriedUntil,
        now
      })
    );
  });
}

export async function buryCardsLocally(
  store: ClientStore,
  input: { cardIds: readonly string[]; now?: number }
): Promise<string[]> {
  const now = input.now ?? store.now();
  const settingsRow = await store.db.settings.get('singleton');
  if (!settingsRow) throw new Error('settings row is missing');
  const settings = toStudySettings(settingsRow);
  const rows = await store.db.card.bulkGet([...input.cardIds]);
  const cards = rows.filter((row): row is NonNullable<typeof row> => row !== undefined);

  const plan = buryCards({
    cards: cards.map(toStudyCard),
    nextDayStart: nextDayStart(now, settings.timezone, settings.dayStartHour),
    now
  });
  const rowById = new Map(cards.map((row) => [row.id, row]));

  await store.write(['card'], async (write) => {
    for (const card of plan.cards) {
      const row = rowById.get(card.id);
      if (!row) continue;
      await write.put('card', {
        ...row,
        buried_until: card.buriedUntil,
        updated_at: now
      });
      await write.outbox(
        'upsert',
        'card',
        card.id,
        cardUpsertPayload({
          id: card.id,
          suspended: card.suspended,
          buriedUntil: card.buriedUntil,
          now
        })
      );
    }
  });

  return plan.cards.map((card) => card.id);
}
