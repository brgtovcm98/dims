import { describe, expect, it } from 'vitest';
import {
  dayEnd,
  dayKey,
  dayStart,
  isSameDay,
  nextDayStart,
  nextLocalTime,
  zonedParts
} from './day.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;

describe('day boundary', () => {
  it('uses the configured hour in UTC (test 8)', () => {
    const before = Date.parse('2026-01-01T03:59:59.999Z');
    const after = Date.parse('2026-01-01T04:00:00.000Z');

    expect(dayKey(before, 'UTC', 4)).toBe('2025-12-31');
    expect(dayKey(after, 'UTC', 4)).toBe('2026-01-01');
    expect(isSameDay(before, after, 'UTC', 4)).toBe(false);
    expect(dayStart(before, 'UTC', 4)).toBe(Date.parse('2025-12-31T04:00:00.000Z'));
    expect(dayStart(after, 'UTC', 4)).toBe(Date.parse('2026-01-01T04:00:00.000Z'));
    expect(nextDayStart(after, 'UTC', 4)).toBe(Date.parse('2026-01-02T04:00:00.000Z'));
    expect(dayEnd(after, 'UTC', 4)).toBe(nextDayStart(after, 'UTC', 4));
  });

  it('converts a non-UTC timezone explicitly', () => {
    const now = Date.parse('2026-01-01T00:30:00.000Z');
    expect(zonedParts(now, 'Asia/Seoul')).toMatchObject({
      year: 2026,
      month: 1,
      day: 1,
      hour: 9
    });
    // 09:00 KST is after 04:00 KST, so the day started at 2025-12-31T19:00Z.
    expect(dayStart(now, 'Asia/Seoul', 4)).toBe(Date.parse('2025-12-31T19:00:00.000Z'));
  });

  it('handles DST day lengths without adding 24 hours', () => {
    const spring = Date.parse('2026-03-07T12:00:00.000Z');
    const autumn = Date.parse('2026-10-31T12:00:00.000Z');

    const springStart = dayStart(spring, 'America/New_York', 4);
    const springNext = nextDayStart(spring, 'America/New_York', 4);
    expect(springNext - springStart).toBe(23 * HOUR);

    const autumnStart = dayStart(autumn, 'America/New_York', 4);
    const autumnNext = nextDayStart(autumn, 'America/New_York', 4);
    expect(autumnNext - autumnStart).toBe(25 * HOUR);
  });

  it('changes the day immediately when the boundary hour changes (C 3절)', () => {
    const now = Date.parse('2026-01-01T05:00:00.000Z');
    expect(dayKey(now, 'UTC', 4)).toBe('2026-01-01');
    expect(dayKey(now, 'UTC', 6)).toBe('2025-12-31');
  });

  it('returns the same start just before the boundary minute', () => {
    const justBefore = Date.parse('2026-01-01T03:59:00.000Z');
    expect(dayStart(justBefore, 'UTC', 4)).toBe(Date.parse('2025-12-31T04:00:00.000Z'));
    expect(nextDayStart(justBefore, 'UTC', 4) - dayStart(justBefore, 'UTC', 4)).toBe(24 * HOUR);
    expect(MINUTE).toBe(60_000);
  });

  it('finds the next strict local wall-clock time and handles DST', () => {
    // Explicit UTC: before 05:30 stays the same local day; exactly 05:30 moves to tomorrow.
    expect(nextLocalTime(Date.parse('2026-02-03T05:29:59.999Z'), 'UTC', 5, 30)).toBe(
      Date.parse('2026-02-03T05:30:00.000Z')
    );
    expect(nextLocalTime(Date.parse('2026-02-03T05:30:00.000Z'), 'UTC', 5, 30)).toBe(
      Date.parse('2026-02-04T05:30:00.000Z')
    );
    // America/New_York on 2026-03-08 springs forward at 02:00; 05:30 is EDT (UTC-4).
    expect(nextLocalTime(Date.parse('2026-03-08T09:00:00.000Z'), 'America/New_York', 5, 30)).toBe(
      Date.parse('2026-03-08T09:30:00.000Z')
    );
    expect(nextLocalTime(Date.parse('2026-03-08T09:30:00.000Z'), 'America/New_York', 5, 30)).toBe(
      Date.parse('2026-03-09T09:30:00.000Z')
    );
  });
});
