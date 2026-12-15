import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '../limits.js';
import {
  reviewPayloadSchema,
  resetPayloadSchema,
  settingsPayloadSchema,
  undoPayloadSchema
} from './sync.js';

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
  it('accepts documented defaults and normal client values', () => {
    expect(parseSettings({}).success).toBe(true);
    expect(
      parseSettings({
        timezone: 'UTC',
        theme: 'dark',
        mcp_notes_as_draft: false,
        desired_retention: 0.86,
        learning_steps: '1m 10m',
        relearning_steps: '10m',
        enable_fuzz: true,
        bury_siblings: false,
        leech_action: 'tag_only',
        model: 'FSRS-7',
        weights: Array.from({ length: 34 }, (_, index) => (index + 1) / 100),
        weights_version: 3
      }).success
    ).toBe(true);
    expect(parseSettings({ theme: 'light', leech_action: 'tag_and_suspend' }).success).toBe(true);
  });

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
      { learning_steps: 'bogus' },
      { learning_steps: '1m bogus' },
      { relearning_steps: '' },
      { relearning_steps: '  ' },
      { relearning_steps: '10x' },
      { timezone: 'Mars/Olympus' },
      { timezone: ' UTC ' },
      { theme: 'neon' },
      { desired_retention: 0 },
      { desired_retention: 1 },
      { desired_retention: -0.1 },
      { desired_retention: 1.1 },
      { leech_action: 'suspend' },
      { model: 'FSRS-6' },
      { weights: [0.1, 0.2] },
      { weights: Array.from({ length: 33 }, () => 0.5) },
      { weights: Array.from({ length: 34 }, () => Number.NaN) },
      { weights_version: 0 },
      { day_start_hour: 24 },
      { new_per_day: Number.MAX_SAFE_INTEGER + 1 },
      { reviews_per_day: Number.MAX_SAFE_INTEGER + 1 },
      { maximum_interval: Number.MAX_SAFE_INTEGER + 1 },
      { leech_threshold: Number.MAX_SAFE_INTEGER + 1 }
    ];
    for (const extra of invalid) {
      expect(parseSettings(extra).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it('keeps the wire protocol at version 3', () => {
    expect(SYNC_PROTOCOL).toBe(3);
  });
});

describe('review/reset/undo payload ids (protocol 3)', () => {
  const reviewBase = {
    card_id: 'card-1',
    rating: 3,
    review_time: 1,
    state_before: 0,
    due_before: 1,
    last_review_before: null,
    stability_before: null,
    stability_fast_before: null,
    difficulty_before: null,
    step_before: 0,
    reps_before: 0,
    lapses_before: 0
  };
  const valid = '0197a5c0-0000-7000-8000-000000000001';

  it('accepts a UUID id and rejects malformed UUIDs', () => {
    expect(reviewPayloadSchema.safeParse({ ...reviewBase, id: valid }).success).toBe(true);
    expect(reviewPayloadSchema.safeParse({ ...reviewBase, id: 'not-a-uuid' }).success).toBe(false);
    expect(resetPayloadSchema.safeParse({ card_id: 'card-1', id: 'not-a-uuid' }).success).toBe(
      false
    );
    expect(
      undoPayloadSchema.safeParse({ card_id: 'card-1', review_id: valid, id: 'not-a-uuid' }).success
    ).toBe(false);
    expect(
      undoPayloadSchema.safeParse({ card_id: 'card-1', review_id: valid, id: valid }).success
    ).toBe(true);
  });

  it('keeps legacy ops without an id acceptable', () => {
    expect(reviewPayloadSchema.safeParse(reviewBase).success).toBe(true);
    expect(resetPayloadSchema.safeParse({ card_id: 'card-1' }).success).toBe(true);
    expect(undoPayloadSchema.safeParse({ card_id: 'card-1', review_id: valid }).success).toBe(true);
  });
});
