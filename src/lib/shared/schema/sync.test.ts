import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '../limits.js';
import { settingsPayloadSchema } from './sync.js';

const BASE = {
  id: 'singleton',
  timezone: 'UTC',
  day_start_hour: 4,
  created_at: 0,
  updated_at: 0
};

function parseSettings(extra: Record<string, unknown>) {
  return settingsPayloadSchema.safeParse({ ...BASE, ...extra });
}

describe('settingsPayloadSchema value rules (C 2절)', () => {
  it('accepts minimum boundaries and large values (no upper bound)', () => {
    expect(
      parseSettings({
        new_per_day: 0,
        reviews_per_day: 0,
        maximum_interval: 1,
        leech_threshold: 1,
        learning_steps: '1m',
        relearning_steps: '10m'
      }).success
    ).toBe(true);
    expect(
      parseSettings({
        new_per_day: 1_000_000,
        reviews_per_day: 999_999,
        maximum_interval: 36501,
        leech_threshold: 10_000
      }).success
    ).toBe(true);
    expect(
      parseSettings({
        new_per_day: Number.MAX_SAFE_INTEGER,
        reviews_per_day: Number.MAX_SAFE_INTEGER,
        maximum_interval: Number.MAX_SAFE_INTEGER,
        leech_threshold: Number.MAX_SAFE_INTEGER
      }).success
    ).toBe(true);
  });

  it('rejects integers below the minimums and empty/whitespace steps', () => {
    const invalid: Array<Record<string, unknown>> = [
      { new_per_day: -1 },
      { reviews_per_day: -1 },
      { maximum_interval: 0 },
      { maximum_interval: -1 },
      { leech_threshold: 0 },
      { leech_threshold: -1 },
      { learning_steps: '' },
      { learning_steps: '   ' },
      { relearning_steps: '' },
      { relearning_steps: '  ' },
      { new_per_day: Number.MAX_SAFE_INTEGER + 1 },
      { reviews_per_day: Number.MAX_SAFE_INTEGER + 1 },
      { maximum_interval: Number.MAX_SAFE_INTEGER + 1 },
      { leech_threshold: Number.MAX_SAFE_INTEGER + 1 }
    ];
    for (const extra of invalid) {
      expect(parseSettings(extra).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('keeps the wire protocol version unchanged', () => {
    expect(SYNC_PROTOCOL).toBe(3);
  });
});
