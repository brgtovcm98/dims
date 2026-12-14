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
  dayStartOf: (dueAt: number) => number = (dueAt) => dueAt
): T[] {
  const rng = createRng(seed);
  const random = new Map(items.map((item) => [item.id, rng()]));
  return [...items].sort((a, b) => {
    const dayA = dayStartOf(a.dueAt);
    const dayB = dayStartOf(b.dueAt);
    if (dayA !== dayB) {
      return dayA - dayB;
    }
    const ra = random.get(a.id) ?? 0;
    const rb = random.get(b.id) ?? 0;
    return ra === rb ? a.id.localeCompare(b.id) : ra - rb;
  });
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
