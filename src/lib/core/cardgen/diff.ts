/**
 * Compares the cards a note should have with the rows that already exist
 * (B 4절): new ids are created, tombstones revived, and stale rows soft-deleted.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { ComputedCard } from './compute.js';

export interface ExistingCardState {
  id: string;
  deletedAt: number | null;
}

export interface CardDiff {
  create: string[];
  revive: string[];
  softDelete: string[];
  keep: string[];
}

export function diffCards(
  existing: readonly ExistingCardState[],
  computed: readonly ComputedCard[]
): CardDiff {
  const existingById = new Map(existing.map((card) => [card.id, card]));
  const computedIds = new Set(computed.map((card) => card.id));

  const create: string[] = [];
  const revive: string[] = [];
  const keep: string[] = [];
  const softDelete: string[] = [];

  for (const card of computed) {
    const row = existingById.get(card.id);
    if (row === undefined) {
      create.push(card.id);
    } else if (row.deletedAt === null) {
      keep.push(card.id);
    } else {
      revive.push(card.id);
    }
  }

  for (const card of existing) {
    if (card.deletedAt === null && !computedIds.has(card.id)) {
      softDelete.push(card.id);
    }
  }

  return { create, revive, softDelete, keep };
}
