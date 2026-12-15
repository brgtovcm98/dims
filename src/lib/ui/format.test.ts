import { describe, expect, it } from 'vitest';
import {
  formatInterval,
  formatPercent,
  formatStudyTime,
  formatStudyTimeDetailed
} from './format.js';

function formatRelativeFuture(timestamp: number, now: number): string {
  return formatInterval(Math.max(0, timestamp - now));
}

describe('format', () => {
  it('formats scheduler intervals', () => {
    expect(formatInterval(30_000)).toBe('<1분');
    expect(formatInterval(60_000)).toBe('1분');
    expect(formatInterval(10 * 60_000)).toBe('10분');
    expect(formatInterval(3 * 3_600_000)).toBe('3시간');
    expect(formatInterval(86_400_000)).toBe('1일');
    expect(formatInterval(31 * 86_400_000)).toBe('1.0개월');
    expect(formatInterval(365 * 86_400_000)).toBe('1.0년');
    expect(formatInterval(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('formats study time and retention', () => {
    expect(formatStudyTime(5 * 60_000)).toBe('5분');
    expect(formatStudyTime(65 * 60_000)).toBe('1시간 5분');
    expect(formatStudyTime(120 * 60_000)).toBe('2시간');
    expect(formatStudyTimeDetailed(0)).toBe('0초');
    expect(formatStudyTimeDetailed(3 * 60_000 + 20_000)).toBe('3분 20초');
    expect(formatStudyTimeDetailed(2 * 60_000)).toBe('2분');
    expect(formatStudyTimeDetailed(65 * 60_000)).toBe('1시간 5분');
    expect(formatPercent(0.923)).toBe('92%');
    expect(formatPercent(null)).toBe('—');
  });

  it('formats a future due time relatively', () => {
    expect(formatRelativeFuture(1000 + 60_000, 1000)).toBe('1분');
  });
});
