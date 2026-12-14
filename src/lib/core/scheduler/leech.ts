/** Leech detection and client outbox ops (C 7절, I 3절). */
import type { OutboxOp, StudySettings } from '../study/types.js';

export const LEECH_TAG = 'leech';

export interface LeechCheck {
  leech: boolean;
  notify: boolean;
}

/**
 * A card is a leech once `lapses` reaches the threshold. Notifications repeat
 * at every half-threshold interval after that (8 → 12 → 16 … for threshold 8).
 */
export function checkLeech(
  lapsesBefore: number,
  lapsesAfter: number,
  threshold: number
): LeechCheck {
  const leech = lapsesAfter >= threshold;
  if (!leech) {
    return { leech: false, notify: false };
  }

  const step = Math.max(1, Math.floor(threshold / 2));
  const bucket = (lapses: number): number =>
    lapses < threshold ? -1 : Math.floor((lapses - threshold) / step);

  return {
    leech: true,
    notify: bucket(lapsesAfter) > bucket(lapsesBefore)
  };
}

export function buildLeechOps(input: {
  noteId: string;
  cardId: string;
  settings: Pick<StudySettings, 'leechAction'>;
}): OutboxOp[] {
  const ops: OutboxOp[] = [
    {
      kind: 'upsert',
      entity: 'note_tag',
      entityId: `${input.noteId}:${LEECH_TAG}`,
      payload: { note_id: input.noteId, tag: LEECH_TAG }
    }
  ];

  if (input.settings.leechAction === 'tag_and_suspend') {
    ops.push({
      kind: 'upsert',
      entity: 'card',
      entityId: input.cardId,
      payload: { suspended: true }
    });
  }

  return ops;
}
