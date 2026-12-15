import { describe, expect, it } from 'vitest';
import {
  SETTINGS_DEFAULTS,
  SETTINGS_INTEGER_MAX,
  normalizeSettingsValues,
  settingsNeedsNormalization
} from './settings.js';

function validRow() {
  return {
    timezone: 'UTC',
    day_start_hour: 6,
    theme: 'light',
    mcp_notes_as_draft: 1,
    desired_retention: 0.86,
    learning_steps: '1m 10m',
    relearning_steps: '10m',
    maximum_interval: 36500,
    enable_fuzz: 1,
    new_per_day: 20,
    reviews_per_day: 200,
    bury_siblings: 1,
    leech_threshold: 8,
    leech_action: 'tag_and_suspend',
    model: 'FSRS-7',
    weights: [0.1, 0.2],
    weights_version: 3,
    created_at: 100,
    updated_at: 200,
    deleted_at: null,
    device_id: null
  };
}

describe('normalizeSettingsValues (C 2절 lower bounds and defaults)', () => {
  it('leaves valid rows unchanged, including a non-standard retention value', () => {
    const row = validRow();
    const result = normalizeSettingsValues(row);
    expect(result.changed).toBe(false);
    expect(result.changedFields).toEqual([]);
    expect(result.row).toEqual(row);
    expect(result.row.desired_retention).toBe(0.86);
    expect(settingsNeedsNormalization(row)).toBe(false);
  });

  it('clamps legacy integers to the shared minimums and restores empty steps', () => {
    const legacy = {
      ...validRow(),
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   '
    };
    const result = normalizeSettingsValues(legacy);
    expect(result.changed).toBe(true);
    expect(result.changedFields).toEqual(
      expect.arrayContaining([
        'new_per_day',
        'reviews_per_day',
        'maximum_interval',
        'leech_threshold',
        'learning_steps',
        'relearning_steps'
      ])
    );
    expect(result.row).toMatchObject({
      new_per_day: 0,
      reviews_per_day: 0,
      maximum_interval: 1,
      leech_threshold: 1,
      learning_steps: SETTINGS_DEFAULTS.learningSteps,
      relearning_steps: SETTINGS_DEFAULTS.relearningSteps
    });
    // Input is not mutated.
    expect(legacy.new_per_day).toBe(-5);
    expect(legacy.learning_steps).toBe('');
    expect(settingsNeedsNormalization(legacy)).toBe(true);
  });

  it('restores defaults for non-numeric or out-of-range legacy fields', () => {
    const result = normalizeSettingsValues({
      ...validRow(),
      timezone: '  ',
      day_start_hour: 99,
      theme: 'neon',
      mcp_notes_as_draft: 2,
      enable_fuzz: 7,
      bury_siblings: 0,
      desired_retention: Number.NaN,
      maximum_interval: Number.POSITIVE_INFINITY,
      leech_action: 'unknown',
      model: '',
      weights: ['bad'],
      weights_version: 0,
      created_at: -1,
      updated_at: 'now',
      deleted_at: -5,
      device_id: 123
    });
    expect(result.changed).toBe(true);
    expect(result.row).toMatchObject({
      timezone: SETTINGS_DEFAULTS.timezone,
      day_start_hour: 23,
      theme: 'system',
      mcp_notes_as_draft: 1,
      enable_fuzz: 1,
      bury_siblings: 0,
      desired_retention: 0.9,
      maximum_interval: 36500,
      leech_action: 'tag_and_suspend',
      model: 'FSRS-7',
      weights: [],
      weights_version: 1,
      created_at: 0,
      updated_at: 0,
      deleted_at: null,
      device_id: null
    });
  });

  it('clamps unsafe integer legacy values to Number.MAX_SAFE_INTEGER and reports them', () => {
    for (const unsafe of [9007199254740992, 1e20, Number.MAX_VALUE]) {
      const result = normalizeSettingsValues({
        ...validRow(),
        new_per_day: unsafe,
        reviews_per_day: unsafe,
        maximum_interval: unsafe,
        leech_threshold: unsafe,
        weights_version: unsafe
      });
      expect(result.changed).toBe(true);
      expect(result.changedFields).toEqual(
        expect.arrayContaining([
          'new_per_day',
          'reviews_per_day',
          'maximum_interval',
          'leech_threshold',
          'weights_version'
        ])
      );
      expect(result.row).toMatchObject({
        new_per_day: SETTINGS_INTEGER_MAX,
        reviews_per_day: SETTINGS_INTEGER_MAX,
        maximum_interval: SETTINGS_INTEGER_MAX,
        leech_threshold: SETTINGS_INTEGER_MAX,
        weights_version: 1
      });
      expect(Number.isSafeInteger(result.row.new_per_day)).toBe(true);
    }

    const boundary = normalizeSettingsValues({
      ...validRow(),
      new_per_day: SETTINGS_INTEGER_MAX,
      maximum_interval: SETTINGS_INTEGER_MAX
    });
    expect(boundary.changed).toBe(false);
  });

  it('normalizes fractional integers to whole numbers at or above the lower bound', () => {
    const result = normalizeSettingsValues({
      ...validRow(),
      new_per_day: 5.9,
      maximum_interval: 1.5,
      leech_threshold: 0.5
    });
    expect(result.row).toMatchObject({
      new_per_day: 5,
      maximum_interval: 1,
      leech_threshold: 1
    });
  });
});
