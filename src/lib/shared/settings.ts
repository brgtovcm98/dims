/**
 * Shared settings value rules (docs/C 2절).
 *
 * Wire schemas (`shared/schema/sync.ts`) and the settings UI validation both
 * read these bounds so client and server enforce the same minimums. There is
 * intentionally no upper bound for these integer settings.
 */
export const SETTINGS_INTEGER_MINIMUMS = {
  newPerDay: 0,
  reviewsPerDay: 0,
  maximumInterval: 1,
  leechThreshold: 1
} as const;

export type SettingsIntegerField = keyof typeof SETTINGS_INTEGER_MINIMUMS;

export function isSettingsIntegerValid(field: SettingsIntegerField, value: number): boolean {
  return Number.isSafeInteger(value) && value >= SETTINGS_INTEGER_MINIMUMS[field];
}

/** C 2절: learning_steps / relearning_steps must not be empty. */
export function hasNonEmptySettingsSteps(value: string): boolean {
  return value.trim().length > 0;
}
