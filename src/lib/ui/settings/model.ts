/**
 * P07 settings screen model (H P07, C 2·3절, B settings).
 *
 * Pure helpers so validation, retention mapping and patch building can be
 * tested without IndexedDB or the DOM. All writes still go through the single
 * `upsertSettingsLocally` path.
 */
import type { SettingsRow, SyncEngineState } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import { parseSteps } from '#lib/core/time/steps.js';
import {
  SETTINGS_INTEGER_MINIMUMS,
  hasNonEmptySettingsSteps,
  isSettingsIntegerValid,
  isValidTimezone
} from '#lib/shared/settings.js';

export { isValidTimezone };

export type SettingsTab = 'general' | 'types' | 'devices' | 'tokens' | 'data';

export const SETTINGS_TABS: readonly {
  id: SettingsTab;
  label: string;
  phoneLabel?: string;
}[] = [
  { id: 'general', label: '일반·학습', phoneLabel: '일반 · 학습' },
  { id: 'types', label: '노트 유형', phoneLabel: '노트 유형' },
  { id: 'devices', label: '기기·동기화', phoneLabel: '동기화' },
  { id: 'tokens', label: 'MCP·활동 기록', phoneLabel: 'MCP' },
  { id: 'data', label: '데이터·백업', phoneLabel: '데이터' }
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

export interface SettingsForm {
  timezone: string;
  dayStartHour: number;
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

export function settingsFormsEqual(left: SettingsForm, right: SettingsForm): boolean {
  return (
    left.timezone === right.timezone &&
    left.dayStartHour === right.dayStartHour &&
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

/** Merges external row changes into fields the user has not edited since the baseline. */
export function mergeSettingsForm(
  current: SettingsForm,
  baseline: SettingsForm,
  incoming: SettingsForm
): SettingsForm {
  return {
    timezone: current.timezone === baseline.timezone ? incoming.timezone : current.timezone,
    dayStartHour:
      current.dayStartHour === baseline.dayStartHour ? incoming.dayStartHour : current.dayStartHour,
    frequency: current.frequency === baseline.frequency ? incoming.frequency : current.frequency,
    newPerDay: current.newPerDay === baseline.newPerDay ? incoming.newPerDay : current.newPerDay,
    reviewsPerDay:
      current.reviewsPerDay === baseline.reviewsPerDay
        ? incoming.reviewsPerDay
        : current.reviewsPerDay,
    learningSteps:
      current.learningSteps === baseline.learningSteps
        ? incoming.learningSteps
        : current.learningSteps,
    relearningSteps:
      current.relearningSteps === baseline.relearningSteps
        ? incoming.relearningSteps
        : current.relearningSteps,
    maximumInterval:
      current.maximumInterval === baseline.maximumInterval
        ? incoming.maximumInterval
        : current.maximumInterval,
    enableFuzz:
      current.enableFuzz === baseline.enableFuzz ? incoming.enableFuzz : current.enableFuzz,
    burySiblings:
      current.burySiblings === baseline.burySiblings ? incoming.burySiblings : current.burySiblings,
    leechThreshold:
      current.leechThreshold === baseline.leechThreshold
        ? incoming.leechThreshold
        : current.leechThreshold,
    leechAction:
      current.leechAction === baseline.leechAction ? incoming.leechAction : current.leechAction,
    mcpNotesAsDraft:
      current.mcpNotesAsDraft === baseline.mcpNotesAsDraft
        ? incoming.mcpNotesAsDraft
        : current.mcpNotesAsDraft
  };
}

function parseInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) return null;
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

  const newPerDay = parseInteger(form.newPerDay);
  if (newPerDay === null || !isSettingsIntegerValid('newPerDay', newPerDay)) {
    errors.newPerDay = `${SETTINGS_INTEGER_MINIMUMS.newPerDay} 이상의 정수로 입력하세요.`;
  }
  const reviewsPerDay = parseInteger(form.reviewsPerDay);
  if (reviewsPerDay === null || !isSettingsIntegerValid('reviewsPerDay', reviewsPerDay)) {
    errors.reviewsPerDay = `${SETTINGS_INTEGER_MINIMUMS.reviewsPerDay} 이상의 정수로 입력하세요.`;
  }

  for (const key of ['learningSteps', 'relearningSteps'] as const) {
    if (!hasNonEmptySettingsSteps(form[key])) {
      errors[key] = '단계를 하나 이상 입력하세요.';
      continue;
    }
    try {
      parseSteps(form[key]);
    } catch {
      errors[key] = "단계는 '1m 10m'처럼 m/h/d 단위(예: 10m, 1h, 1d)로 입력하세요.";
    }
  }

  const maximumInterval = parseInteger(form.maximumInterval);
  if (maximumInterval === null || !isSettingsIntegerValid('maximumInterval', maximumInterval)) {
    errors.maximumInterval = `${SETTINGS_INTEGER_MINIMUMS.maximumInterval} 이상의 정수로 입력하세요.`;
  }
  const leechThreshold = parseInteger(form.leechThreshold);
  if (leechThreshold === null || !isSettingsIntegerValid('leechThreshold', leechThreshold)) {
    errors.leechThreshold = `${SETTINGS_INTEGER_MINIMUMS.leechThreshold} 이상의 정수로 입력하세요.`;
  }
  if (!LEECH_ACTIONS.some((action) => action.id === form.leechAction)) {
    errors.leechAction = '거머리 동작을 선택하세요.';
  }
  if (!RETENTION_LEVELS.some((level) => level.id === form.frequency)) {
    errors.frequency = '복습 빈도를 선택하세요.';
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

/** Builds the `upsertSettingsLocally` patch from fields the user changed from the baseline. */
export function buildSettingsPatch(
  baseline: SettingsForm,
  form: SettingsForm
): Partial<SettingsRow> {
  const patch: Partial<SettingsRow> = {};

  const timezone = form.timezone.trim();
  if (timezone !== baseline.timezone.trim()) patch.timezone = timezone;
  if (form.dayStartHour !== baseline.dayStartHour) patch.day_start_hour = form.dayStartHour;

  if (form.frequency !== baseline.frequency) {
    patch.desired_retention = retentionFromFrequency(form.frequency);
  }

  const newPerDay = parseInteger(form.newPerDay);
  if (
    newPerDay !== null &&
    isSettingsIntegerValid('newPerDay', newPerDay) &&
    newPerDay !== parseInteger(baseline.newPerDay)
  ) {
    patch.new_per_day = newPerDay;
  }
  const reviewsPerDay = parseInteger(form.reviewsPerDay);
  if (
    reviewsPerDay !== null &&
    isSettingsIntegerValid('reviewsPerDay', reviewsPerDay) &&
    reviewsPerDay !== parseInteger(baseline.reviewsPerDay)
  ) {
    patch.reviews_per_day = reviewsPerDay;
  }

  const learningSteps = normalizeSteps(form.learningSteps);
  if (learningSteps !== normalizeSteps(baseline.learningSteps)) {
    patch.learning_steps = learningSteps;
  }
  const relearningSteps = normalizeSteps(form.relearningSteps);
  if (relearningSteps !== normalizeSteps(baseline.relearningSteps)) {
    patch.relearning_steps = relearningSteps;
  }

  const maximumInterval = parseInteger(form.maximumInterval);
  if (
    maximumInterval !== null &&
    isSettingsIntegerValid('maximumInterval', maximumInterval) &&
    maximumInterval !== parseInteger(baseline.maximumInterval)
  ) {
    patch.maximum_interval = maximumInterval;
  }

  const enableFuzz = form.enableFuzz ? 1 : 0;
  if (form.enableFuzz !== baseline.enableFuzz) patch.enable_fuzz = enableFuzz;
  const burySiblings = form.burySiblings ? 1 : 0;
  if (form.burySiblings !== baseline.burySiblings) patch.bury_siblings = burySiblings;

  const leechThreshold = parseInteger(form.leechThreshold);
  if (
    leechThreshold !== null &&
    isSettingsIntegerValid('leechThreshold', leechThreshold) &&
    leechThreshold !== parseInteger(baseline.leechThreshold)
  ) {
    patch.leech_threshold = leechThreshold;
  }
  if (form.leechAction !== baseline.leechAction) patch.leech_action = form.leechAction;

  if (form.mcpNotesAsDraft !== baseline.mcpNotesAsDraft) {
    patch.mcp_notes_as_draft = form.mcpNotesAsDraft ? 1 : 0;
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

export type PersistedStorageState = 'persisted' | 'not_persisted' | 'unsupported' | 'unknown';

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '확인할 수 없음';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) return `${Math.round(value)}B`;
  const rounded =
    value >= 10 || Number.isInteger(value) ? Math.round(value) : Number(value.toFixed(1));
  return `${rounded}${units[unitIndex]}`;
}

export function persistedStorageLabel(state: PersistedStorageState): string {
  switch (state) {
    case 'persisted':
      return '지속 저장 사용 중';
    case 'not_persisted':
      return '지속 저장 미요청';
    case 'unsupported':
      return '지원하지 않음';
    default:
      return '확인 중';
  }
}

export function storageUsageLabel(
  supported: boolean,
  usageBytes: number | null,
  quotaBytes: number | null
): string {
  if (!supported || usageBytes === null) return '지원하지 않음';
  const used = formatBytes(usageBytes);
  if (quotaBytes === null) return used;
  return `${used} / ${formatBytes(quotaBytes)}`;
}

/** Next focused tab index for the settings tablist keyboard interaction. */
export function settingsTabIndexForKey(key: string, index: number): number | null {
  if (key === 'ArrowLeft') return (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
  if (key === 'ArrowRight') return (index + 1) % SETTINGS_TABS.length;
  if (key === 'Home') return 0;
  if (key === 'End') return SETTINGS_TABS.length - 1;
  return null;
}

/** Signature of unsent outbox/media counts compared before destructive dialogs. */
export function pendingSnapshotSignature(pending: { changes: number; media: number }): string {
  return `${pending.changes}:${pending.media}`;
}

/** Korean toast message for a manual sync result. */
export function syncResultMessage(state: SyncEngineState, online: boolean): string {
  if (state === 'idle') return '동기화했습니다.';
  if (state === 'offline' || !online) return '오프라인 상태입니다.';
  if (state === 'auth_required') return '다시 로그인이 필요합니다.';
  if (state === 'device_revoked') return '이 기기는 폐기되었습니다.';
  if (state === 'upgrade_required') return '앱 업데이트가 필요합니다.';
  if (state === 'device_changed') return '기기 변경 확인이 필요합니다.';
  return '동기화하지 못했습니다.';
}
