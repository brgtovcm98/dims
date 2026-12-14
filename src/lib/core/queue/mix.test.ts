import { describe, expect, it } from 'vitest';
import { dayStart, nextDayStart } from '../time/day.js';
import { mixNew, sortReviewsByDue } from './mix.js';

describe('new/review mixing', () => {
  it('keeps every card and does not put all new cards at the end', () => {
    const mixed = mixNew(['r1', 'r2', 'r3', 'r4'], ['n1', 'n2']);
    expect(mixed).toHaveLength(6);
    expect(mixed.filter((entry) => entry.startsWith('n'))).toEqual(['n1', 'n2']);
    expect(mixed.slice(-2)).not.toEqual(['n1', 'n2']);
  });

  it('returns the original list when one side is empty', () => {
    expect(mixNew(['r1', 'r2'], [])).toEqual(['r1', 'r2']);
    expect(mixNew([], ['n1', 'n2'])).toEqual(['n1', 'n2']);
  });
});

describe('review ordering', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const dayStartOf = (dueAt: number) => Math.floor(dueAt / DAY) * DAY;
  const card = (id: string, dueAt: number) => ({ id, dueAt });

  it('keeps earlier days first and shuffles within the same day (C 4절)', () => {
    const yesterday = [card('a1', -3 * 60_000), card('a2', -2 * 60_000)];
    const today = [card('b1', 60_000), card('b2', 120_000), card('b3', 180_000)];
    const ordered = sortReviewsByDue([...today, ...yesterday], 42, dayStartOf);

    expect(
      ordered
        .map((item) => item.id)
        .slice(0, 2)
        .sort()
    ).toEqual(['a1', 'a2']);
    expect(
      ordered
        .map((item) => item.id)
        .slice(2)
        .sort()
    ).toEqual(['b1', 'b2', 'b3']);
    // Within one day the order comes from the seeded rng, not the due time.
    const firstRun = ordered.map((item) => item.id).join(',');
    const rerun = sortReviewsByDue([...today, ...yesterday], 42, dayStartOf)
      .map((item) => item.id)
      .join(',');
    expect(firstRun).toBe(rerun);
  });

  it('shuffles same-day cards for at least one of a few seeds', () => {
    const today = [card('b1', 60_000), card('b2', 120_000), card('b3', 180_000)];
    const dueOrder = ['b1', 'b2', 'b3'];
    const shuffledSomewhere = [1, 2, 3, 4, 5].some((seed) => {
      const ids = sortReviewsByDue(today, seed, dayStartOf).map((item) => item.id);
      return ids.join(',') !== dueOrder.join(',');
    });
    expect(shuffledSomewhere).toBe(true);
  });

  it('buckets days once without changing order across days and DST boundaries', () => {
    const timezone = 'America/New_York';
    const hour = 4;
    const ds = (dueAt: number) => dayStart(dueAt, timezone, hour);
    const nds = (dueAt: number) => nextDayStart(dueAt, timezone, hour);
    const base = Date.parse('2026-03-07T12:00:00.000Z'); // spans US spring DST change
    const items = Array.from({ length: 200 }, (_, index) => ({
      id: `card-${String(index).padStart(3, '0')}`,
      dueAt: base + (index - 100) * 3 * 60 * 60 * 1000 + (index % 7) * 60_000
    }));

    const optimized = sortReviewsByDue(items, 123, ds, nds).map((item) => item.id);
    const perItem = sortReviewsByDue(items, 123, ds).map((item) => item.id);
    expect(optimized).toEqual(perItem);
  });

  it('buckets days once without changing order across a fall-back DST boundary', () => {
    const timezone = 'America/New_York';
    const hour = 4;
    const ds = (dueAt: number) => dayStart(dueAt, timezone, hour);
    const nds = (dueAt: number) => nextDayStart(dueAt, timezone, hour);
    // 2026-11-01 is the US fall-back transition (25-hour local day).
    const base = Date.parse('2026-10-31T12:00:00.000Z');
    const items = Array.from({ length: 200 }, (_, index) => ({
      id: `card-${String(index).padStart(3, '0')}`,
      dueAt: base + (index - 100) * 3 * 60 * 60 * 1000 + (index % 7) * 60_000
    }));

    const optimized = sortReviewsByDue(items, 456, ds, nds).map((item) => item.id);
    const perItem = sortReviewsByDue(items, 456, ds).map((item) => item.id);
    expect(optimized).toEqual(perItem);
  });
});
