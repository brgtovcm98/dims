/**
 * P07 settings screen model (H P07, C 2·3절, B settings).
 *
 * Pure helpers so validation, retention mapping and patch building can be
 * tested without IndexedDB or the DOM. All writes still go through the single
 * `upsertSettingsLocally` path.
 */
import type { SettingsRow } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import { parseSteps } from '#lib/core/time/steps.js';

export type SettingsTab = 'general' | 'types' | 'devices' | 'tokens' | 'data';

export const SETTINGS_TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: 'general', label: '일반·학습' },
  { id: 'types', label: '노트 유형' },
  { id: 'devices', label: '기기·동기화' },
  { id: 'tokens', label: 'MCP 토큰' },
  { id: 'data', label: '데이터·백업' }
];

export function parseSettingsTab(value: string | null | undefined): SettingsTab {
  return SETTINGS_TABS.some((tab) => tab.id === value) ? (value as SettingsTab) : 'general';
}

export type ThemePreference = 'system' | 'light' | 'dark';
export type RetentionLevelId = 'rare' | 'normal' | 'often';

/** C 2절 / B settings: UI 3단계 ↔ FSRS desired_retention. */
export const RETENTION_LEVELS: readonly {
  id: RetentionLevelId;
  label: string;
  retention: number;
  hint: string;
}[] = [
  { id: 'rare', label: '가끔', retention: 0.85, hint: '복습 간격이 길어집니다' },
  { id: 'normal', label: '보통', retention: 0.9, hint: '권장 기본값' },
  { id: 'often', label: '자주', retention: 0.94, hint: '복습 간격이 짧아집니다' }
];

export function frequencyFromRetention(value: number): RetentionLevelId {
  if (!Number.isFinite(value)) return 'normal';
  let best = RETENTION_LEVELS[0]!;
  let bestDistance = Math.abs(value - best.retention);
  for (const level of RETENTION_LEVELS.slice(1)) {
    const distance = Math.abs(value - level.retention);
    if (distance < bestDistance) {
      best = level;
      bestDistance = distance;
    }
  }
  return best.id;
}

export function retentionFromFrequency(frequency: RetentionLevelId): number {
  return (RETENTION_LEVELS.find((level) => level.id === frequency) ?? RETENTION_LEVELS[1]!)
    .retention;
}

export const THEME_OPTIONS: readonly { id: ThemePreference; label: string }[] = [
  { id: 'system', label: '시스템' },
  { id: 'light', label: '밝게' },
  { id: 'dark', label: '어둡게' }
];

export const LEECH_ACTIONS: readonly { id: 'tag_and_suspend' | 'tag_only'; label: string }[] = [
  { id: 'tag_and_suspend', label: '거머리 태그 + 카드 보류' },
  { id: 'tag_only', label: '거머리 태그만' }
];

export const TIMEZONE_SUGGESTIONS = [
  'UTC',
  'Asia/Seoul',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin'
] as const;

export const DAILY_LIMIT_MAX = 99_999;
export const MAXIMUM_INTERVAL_MAX = 36_500;
export const LEECH_THRESHOLD_MAX = 9_999;

export interface SettingsForm {
  timezone: string;
  dayStartHour: number;
  theme: ThemePreference;
  frequency: RetentionLevelId;
  newPerDay: string;
  reviewsPerDay: string;
  learningSteps: string;
  relearningSteps: string;
  maximumInterval: string;
  enableFuzz: boolean;
  burySiblings: boolean;
  leechThreshold: string;
  leechAction: 'tag_and_suspend' | 'tag_only';
  mcpNotesAsDraft: boolean;
}

export type SettingsFieldKey = keyof SettingsForm;

export interface SettingsValidation {
  errors: Partial<Record<SettingsFieldKey, string>>;
  warnings: string[];
}

function isTheme(value: string): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function settingsFormsEqual(left: SettingsForm, right: SettingsForm): boolean {
  return (
    left.timezone === right.timezone &&
    left.dayStartHour === right.dayStartHour &&
    left.theme === right.theme &&
    left.frequency === right.frequency &&
    left.newPerDay === right.newPerDay &&
    left.reviewsPerDay === right.reviewsPerDay &&
    left.learningSteps === right.learningSteps &&
    left.relearningSteps === right.relearningSteps &&
    left.maximumInterval === right.maximumInterval &&
    left.enableFuzz === right.enableFuzz &&
    left.burySiblings === right.burySiblings &&
    left.leechThreshold === right.leechThreshold &&
    left.leechAction === right.leechAction &&
    left.mcpNotesAsDraft === right.mcpNotesAsDraft
  );
}

export function settingsFormFromRow(row: SettingsRow): SettingsForm {
  return {
    timezone: row.timezone,
    dayStartHour: row.day_start_hour,
    theme: isTheme(row.theme) ? row.theme : 'system',
    frequency: frequencyFromRetention(row.desired_retention),
    newPerDay: String(row.new_per_day),
    reviewsPerDay: String(row.reviews_per_day),
    learningSteps: row.learning_steps,
    relearningSteps: row.relearning_steps,
    maximumInterval: String(row.maximum_interval),
    enableFuzz: row.enable_fuzz === 1,
    burySiblings: row.bury_siblings === 1,
    leechThreshold: String(row.leech_threshold),
    leechAction: row.leech_action === 'tag_only' ? 'tag_only' : 'tag_and_suspend',
    mcpNotesAsDraft: row.mcp_notes_as_draft === 1
  };
}

export function defaultSettingsForm(): SettingsForm {
  return settingsFormFromRow(defaultSettingsRow(0));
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

function parseIntegerInRange(value: string, min: number, max: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

const STEP_DURATION: Record<string, number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000
};

/** True when any step in the list is one day or longer (C 2절 warning). */
export function hasLongStep(input: string): boolean {
  let steps: string[];
  try {
    steps = parseSteps(input);
  } catch {
    return false;
  }
  return steps.some((step) => {
    const match = /^(\d+(?:\.\d+)?)([mhd])$/.exec(step);
    if (!match) return false;
    const amount = Number(match[1]);
    const unit = match[2]!;
    return amount * STEP_DURATION[unit]! >= STEP_DURATION.d!;
  });
}

export function normalizeSteps(input: string): string {
  try {
    return parseSteps(input).join(' ');
  } catch {
    return input.trim();
  }
}

export function validateSettingsForm(form: SettingsForm): SettingsValidation {
  const errors: Partial<Record<SettingsFieldKey, string>> = {};
  const warnings: string[] = [];

  if (!form.timezone.trim()) {
    errors.timezone = '시간대를 입력하세요.';
  } else if (!isValidTimezone(form.timezone)) {
    errors.timezone = '알 수 없는 시간대입니다. IANA 이름(예: UTC)으로 입력하세요.';
  }

  if (!Number.isInteger(form.dayStartHour) || form.dayStartHour < 0 || form.dayStartHour > 23) {
    errors.dayStartHour = '하루 시작 시각은 0~23시 사이여야 합니다.';
  }

  if (parseIntegerInRange(form.newPerDay, 0, DAILY_LIMIT_MAX) === null) {
    errors.newPerDay = `0~${DAILY_LIMIT_MAX} 사이의 정수로 입력하세요.`;
  }
  if (parseIntegerInRange(form.reviewsPerDay, 0, DAILY_LIMIT_MAX) === null) {
    errors.reviewsPerDay = `0~${DAILY_LIMIT_MAX} 사이의 정수로 입력하세요.`;
  }

  for (const key of ['learningSteps', 'relearningSteps'] as const) {
    try {
      parseSteps(form[key]);
    } catch {
      errors[key] = "단계는 '1m 10m'처럼 m/h/d 단위(예: 10m, 1h, 1d)로 입력하세요.";
    }
  }

  if (parseIntegerInRange(form.maximumInterval, 1, MAXIMUM_INTERVAL_MAX) === null) {
    errors.maximumInterval = `1~${MAXIMUM_INTERVAL_MAX} 사이의 정수로 입력하세요.`;
  }
  if (parseIntegerInRange(form.leechThreshold, 1, LEECH_THRESHOLD_MAX) === null) {
    errors.leechThreshold = `1~${LEECH_THRESHOLD_MAX} 사이의 정수로 입력하세요.`;
  }
  if (!LEECH_ACTIONS.some((action) => action.id === form.leechAction)) {
    errors.leechAction = '거머리 동작을 선택하세요.';
  }
  if (!RETENTION_LEVELS.some((level) => level.id === form.frequency)) {
    errors.frequency = '복습 빈도를 선택하세요.';
  }
  if (!isTheme(form.theme)) {
    errors.theme = '화면 테마를 선택하세요.';
  }

  if (hasLongStep(form.learningSteps)) {
    warnings.push(
      '학습 단계에 1일 이상이 포함되어 있습니다. 하루 경계를 넘으면 일 단위로 처리됩니다.'
    );
  }
  if (hasLongStep(form.relearningSteps)) {
    warnings.push(
      '재학습 단계에 1일 이상이 포함되어 있습니다. 하루 경계를 넘으면 일 단위로 처리됩니다.'
    );
  }

  return { errors, warnings };
}

/** Builds the `upsertSettingsLocally` patch from only the changed fields. */
export function buildSettingsPatch(row: SettingsRow, form: SettingsForm): Partial<SettingsRow> {
  const patch: Partial<SettingsRow> = {};

  const timezone = form.timezone.trim();
  if (timezone !== row.timezone) patch.timezone = timezone;
  if (form.dayStartHour !== row.day_start_hour) patch.day_start_hour = form.dayStartHour;
  if (form.theme !== row.theme) patch.theme = form.theme;

  const retention = retentionFromFrequency(form.frequency);
  if (retention !== row.desired_retention) patch.desired_retention = retention;

  const newPerDay = parseIntegerInRange(form.newPerDay, 0, DAILY_LIMIT_MAX);
  if (newPerDay !== null && newPerDay !== row.new_per_day) patch.new_per_day = newPerDay;
  const reviewsPerDay = parseIntegerInRange(form.reviewsPerDay, 0, DAILY_LIMIT_MAX);
  if (reviewsPerDay !== null && reviewsPerDay !== row.reviews_per_day) {
    patch.reviews_per_day = reviewsPerDay;
  }

  const learningSteps = normalizeSteps(form.learningSteps);
  if (learningSteps !== row.learning_steps) patch.learning_steps = learningSteps;
  const relearningSteps = normalizeSteps(form.relearningSteps);
  if (relearningSteps !== row.relearning_steps) patch.relearning_steps = relearningSteps;

  const maximumInterval = parseIntegerInRange(form.maximumInterval, 1, MAXIMUM_INTERVAL_MAX);
  if (maximumInterval !== null && maximumInterval !== row.maximum_interval) {
    patch.maximum_interval = maximumInterval;
  }

  const enableFuzz = form.enableFuzz ? 1 : 0;
  if (enableFuzz !== row.enable_fuzz) patch.enable_fuzz = enableFuzz;
  const burySiblings = form.burySiblings ? 1 : 0;
  if (burySiblings !== row.bury_siblings) patch.bury_siblings = burySiblings;

  const leechThreshold = parseIntegerInRange(form.leechThreshold, 1, LEECH_THRESHOLD_MAX);
  if (leechThreshold !== null && leechThreshold !== row.leech_threshold) {
    patch.leech_threshold = leechThreshold;
  }
  if (form.leechAction !== row.leech_action) patch.leech_action = form.leechAction;

  const mcpNotesAsDraft = form.mcpNotesAsDraft ? 1 : 0;
  if (mcpNotesAsDraft !== row.mcp_notes_as_draft) {
    patch.mcp_notes_as_draft = mcpNotesAsDraft;
  }

  return patch;
}

/** Mirrors the server's default device name from the User-Agent (I 7절 login). */
export function localDeviceName(userAgent: string | null | undefined): string {
  const value = userAgent ?? '';
  if (/iPhone/i.test(value)) return 'iPhone';
  if (/iPad/i.test(value)) return 'iPad';
  if (/Android/i.test(value)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(value)) return 'Mac';
  if (/Windows/i.test(value)) return 'Windows';
  if (/Linux/i.test(value)) return 'Linux';
  return '기기';
}

/** Human-readable clock skew; 0 means no detected difference. */
export function formatClockOffset(ms: number): string {
  if (!Number.isFinite(ms) || Math.abs(ms) < 1) return '없음';
  const sign = ms > 0 ? '+' : '-';
  const abs = Math.abs(ms);
  let duration: string;
  if (abs < 1_000) {
    duration = `${Math.round(abs)}ms`;
  } else if (abs < 60_000) {
    const seconds = abs / 1_000;
    duration = `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}초`;
  } else if (abs < 3_600_000) {
    const minutes = abs / 60_000;
    duration = `${minutes < 10 ? minutes.toFixed(1) : Math.round(minutes)}분`;
  } else {
    const hours = abs / 3_600_000;
    duration = `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}시간`;
  }
  return `${sign}${duration} (${ms > 0 ? '기기 시계가 빠름' : '기기 시계가 느림'})`;
}

export function shortSha(sha256: string): string {
  return sha256.length > 10 ? `${sha256.slice(0, 10)}…` : sha256;
}
