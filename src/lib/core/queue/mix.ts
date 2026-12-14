/** Deterministic shuffling and new/review interleaving (C 4절). */

export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Review ordering: earlier days first, then random within the same day
 * (C 4절 "기한 순, 같은 날은 무작위"). `dayStartOf` maps a due time to the
 * UTC start of the day it belongs to; without it the exact due time is used.
 */
export function sortReviewsByDue<T extends { id: string; dueAt: number }>(
  items: T[],
  seed: number,
  dayStartOf: (dueAt: number) => number = (dueAt) => dueAt,
  nextDayStartOf?: (dueAt: number) => number
): T[] {
  const rng = createRng(seed);
  // Random values are assigned in input order, then the day bucket is computed
  // once per occupied day (timezone formatting is much more expensive than
  // comparing numbers). This preserves the exact ordering of the per-item
  // `dayStartOf` version while scaling to large queues.
  const decorated = items.map((item) => ({ item, random: rng(), day: 0 }));
  if (decorated.length > 0) {
    if (!nextDayStartOf) {
      for (const entry of decorated) {
        entry.day = dayStartOf(entry.item.dueAt);
      }
    } else {
      const byDue = [...decorated].sort((a, b) => a.item.dueAt - b.item.dueAt);
      let day = dayStartOf(byDue[0].item.dueAt);
      let dayEnd = nextDayStartOf(byDue[0].item.dueAt);
      for (const entry of byDue) {
        if (entry.item.dueAt >= dayEnd) {
          day = dayStartOf(entry.item.dueAt);
          dayEnd = nextDayStartOf(entry.item.dueAt);
        }
        entry.day = day;
      }
    }
  }
  decorated.sort((a, b) => {
    if (a.day !== b.day) {
      return a.day - b.day;
    }
    return a.random === b.random ? a.item.id.localeCompare(b.item.id) : a.random - b.random;
  });
  return decorated.map((entry) => entry.item);
}

/**
 * Places N new cards evenly among R review cards. The i-th new card targets
 * round((i + 1) * (R + N) / (N + 1)) in the final sequence; collisions fall
 * into the next free slot.
 */
export function mixNew<Review, New>(reviews: Review[], newCards: New[]): Array<Review | New> {
  const reviewCount = reviews.length;
  const newCount = newCards.length;
  const total = reviewCount + newCount;
  if (newCount === 0) {
    return [...reviews];
  }
  if (reviewCount === 0) {
    return [...newCards];
  }

  const slots = new Set<number>();
  for (let index = 0; index < newCount; index += 1) {
    let position = Math.round(((index + 1) * total) / (newCount + 1)) - 1;
    if (position < 0) position = 0;
    if (position >= total) position = total - 1;
    while (slots.has(position) && position < total - 1) {
      position += 1;
    }
    while (slots.has(position) && position > 0) {
      position -= 1;
    }
    slots.add(position);
  }

  const result: Array<Review | New> = [];
  let reviewIndex = 0;
  let newIndex = 0;
  for (let position = 0; position < total; position += 1) {
    if (slots.has(position)) {
      result.push(newCards[newIndex]);
      newIndex += 1;
    } else {
      result.push(reviews[reviewIndex]);
      reviewIndex += 1;
    }
  }
  return result;
}
