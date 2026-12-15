/**
 * Shared settings value rules (docs/C 2절).
 *
 * Wire schemas (`shared/schema/sync.ts`) and the settings UI validation both
 * read these bounds so client and server enforce the same minimums. There is
 * no domain upper bound; values must stay within safe integers (docs/C 2절).
 */
import { parseSteps } from '../core/time/steps.js';

export const SETTINGS_INTEGER_MINIMUMS = {
  newPerDay: 0,
  reviewsPerDay: 0,
  maximumInterval: 1,
  leechThreshold: 1
} as const;

export const SETTINGS_INTEGER_MAX = Number.MAX_SAFE_INTEGER;

export type SettingsIntegerField = keyof typeof SETTINGS_INTEGER_MINIMUMS;

export function isSettingsIntegerValid(field: SettingsIntegerField, value: number): boolean {
  return Number.isSafeInteger(value) && value >= SETTINGS_INTEGER_MINIMUMS[field];
}

/** FSRS-7 requires its own 34 weights when custom weights are provided. */
export const SETTINGS_FSRS7_WEIGHT_COUNT = 34;

/** C 2절: learning_steps / relearning_steps must not be empty. */
export function hasNonEmptySettingsSteps(value: string): boolean {
  return value.trim().length > 0;
}

/** C 2절: step strings must be parseable by the scheduler format. */
export function isValidSettingsSteps(value: string): boolean {
  if (!hasNonEmptySettingsSteps(value)) return false;
  try {
    return parseSteps(value).length > 0;
  } catch {
    return false;
  }
}

export function isValidTimezone(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** C 2절: weights are empty (model defaults) or the 34 finite FSRS-7 weights. */
export function isValidSettingsWeights(weights: readonly number[]): boolean {
  if (weights.length === 0) return true;
  return (
    weights.length === SETTINGS_FSRS7_WEIGHT_COUNT &&
    weights.every((weight) => typeof weight === 'number' && Number.isFinite(weight))
  );
}

/**
 * Defaults restored when a legacy local settings row is missing or invalid
 * (docs/C 2절, docs/B settings). Kept here so client normalization has one
 * source shared by P07 and the theme/sidebar write path.
 */
export const SETTINGS_DEFAULTS = {
  timezone: 'Asia/Tokyo',
  dayStartHour: 4,
  theme: 'system',
  desiredRetention: 0.9,
  learningSteps: '1m 10m',
  relearningSteps: '10m',
  maximumInterval: 36500,
  newPerDay: 20,
  reviewsPerDay: 200,
  leechThreshold: 8,
  leechAction: 'tag_and_suspend',
  model: 'FSRS-7',
  weightsVersion: 1
} as const;

export interface SettingsNormalizationResult<T> {
  row: T;
  changed: boolean;
  /** snake_case field names whose values were clamped or restored. */
  changedFields: string[];
}

function normalizeLowerBoundInteger(value: unknown, minimum: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const integer = Math.trunc(value);
  const clamped = Math.min(SETTINGS_INTEGER_MAX, Math.max(minimum, integer));
  return Number.isSafeInteger(clamped) ? clamped : fallback;
}

function normalizeBoundedInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const integer = Math.trunc(value);
  return Math.min(maximum, Math.max(minimum, integer));
}

function normalizeText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function normalizeStepsValue(value: unknown, fallback: string): string {
  return typeof value === 'string' && hasNonEmptySettingsSteps(value) ? value : fallback;
}

function normalizeFlag(value: unknown, fallback: 0 | 1): 0 | 1 {
  if (value === 1 || value === true) return 1;
  if (value === 0 || value === false) return 0;
  return fallback;
}

function normalizeTimestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const integer = Math.trunc(value);
  const clamped = Math.min(SETTINGS_INTEGER_MAX, Math.max(0, integer));
  return Number.isSafeInteger(clamped) ? clamped : 0;
}

function normalizeNullableTimestamp(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const integer = Math.trunc(value);
  if (integer < 0) return null;
  const clamped = Math.min(SETTINGS_INTEGER_MAX, integer);
  return Number.isSafeInteger(clamped) ? clamped : null;
}

function normalizeNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function normalizeTheme(value: unknown): string {
  return value === 'system' || value === 'light' || value === 'dark'
    ? value
    : SETTINGS_DEFAULTS.theme;
}

function normalizeLeechAction(value: unknown): string {
  return value === 'tag_and_suspend' || value === 'tag_only'
    ? value
    : SETTINGS_DEFAULTS.leechAction;
}

function normalizeWeights(value: unknown): number[] {
  if (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  ) {
    return value as number[];
  }
  return [];
}

/**
 * Normalizes legacy local settings values to the C 2절 lower bounds and
 * defaults before an outbox payload is built. The wire schema and protocol
 * stay unchanged; only the row sent (and kept locally) is normalized.
 * Non-standard but valid values (e.g. desired_retention 0.86) are preserved.
 */
export function normalizeSettingsValues<T extends object>(
  input: T
): SettingsNormalizationResult<T> {
  const source = input as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  const changedFields: string[] = [];
  const assign = (key: string, value: unknown) => {
    normalized[key] = value;
    if (!Object.is(source[key], value)) changedFields.push(key);
  };

  assign('timezone', normalizeText(source.timezone, SETTINGS_DEFAULTS.timezone));
  assign(
    'day_start_hour',
    normalizeBoundedInteger(source.day_start_hour, 0, 23, SETTINGS_DEFAULTS.dayStartHour)
  );
  assign('theme', normalizeTheme(source.theme));
  assign('mcp_notes_as_draft', normalizeFlag(source.mcp_notes_as_draft, 1));
  assign(
    'desired_retention',
    typeof source.desired_retention === 'number' && Number.isFinite(source.desired_retention)
      ? source.desired_retention
      : SETTINGS_DEFAULTS.desiredRetention
  );
  assign(
    'learning_steps',
    normalizeStepsValue(source.learning_steps, SETTINGS_DEFAULTS.learningSteps)
  );
  assign(
    'relearning_steps',
    normalizeStepsValue(source.relearning_steps, SETTINGS_DEFAULTS.relearningSteps)
  );
  assign(
    'maximum_interval',
    normalizeLowerBoundInteger(
      source.maximum_interval,
      SETTINGS_INTEGER_MINIMUMS.maximumInterval,
      SETTINGS_DEFAULTS.maximumInterval
    )
  );
  assign('enable_fuzz', normalizeFlag(source.enable_fuzz, 1));
  assign(
    'new_per_day',
    normalizeLowerBoundInteger(
      source.new_per_day,
      SETTINGS_INTEGER_MINIMUMS.newPerDay,
      SETTINGS_DEFAULTS.newPerDay
    )
  );
  assign(
    'reviews_per_day',
    normalizeLowerBoundInteger(
      source.reviews_per_day,
      SETTINGS_INTEGER_MINIMUMS.reviewsPerDay,
      SETTINGS_DEFAULTS.reviewsPerDay
    )
  );
  assign('bury_siblings', normalizeFlag(source.bury_siblings, 1));
  assign(
    'leech_threshold',
    normalizeLowerBoundInteger(
      source.leech_threshold,
      SETTINGS_INTEGER_MINIMUMS.leechThreshold,
      SETTINGS_DEFAULTS.leechThreshold
    )
  );
  assign('leech_action', normalizeLeechAction(source.leech_action));
  assign('model', normalizeText(source.model, SETTINGS_DEFAULTS.model));
  assign('weights', normalizeWeights(source.weights));
  assign(
    'weights_version',
    typeof source.weights_version === 'number' &&
      Number.isSafeInteger(source.weights_version) &&
      source.weights_version >= SETTINGS_DEFAULTS.weightsVersion
      ? source.weights_version
      : SETTINGS_DEFAULTS.weightsVersion
  );
  assign('created_at', normalizeTimestamp(source.created_at));
  assign('updated_at', normalizeTimestamp(source.updated_at));
  assign('deleted_at', normalizeNullableTimestamp(source.deleted_at));
  assign('device_id', normalizeNullableString(source.device_id));

  return {
    row: { ...source, ...normalized } as T,
    changed: changedFields.length > 0,
    changedFields
  };
}

/** True when a stored row contains legacy values that a write would normalize. */
export function settingsNeedsNormalization(input: object): boolean {
  return normalizeSettingsValues(input).changed;
}
