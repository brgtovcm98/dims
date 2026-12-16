import { describe, expect, it } from 'vitest';
import type { SettingsRow } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import {
  buildSettingsPatch,
  defaultSettingsForm,
  formatBytes,
  formatClockOffset,
  frequencyFromRetention,
  hasLongStep,
  isValidTimezone,
  localDeviceName,
  mergeSettingsForm,
  normalizeSteps,
  parseSettingsTab,
  pendingSnapshotSignature,
  persistedStorageLabel,
  retentionFromFrequency,
  settingsFormFromRow,
  settingsFormsEqual,
  settingsTabIndexForKey,
  shortSha,
  storageUsageLabel,
  syncResultMessage,
  validateSettingsForm
} from './model.js';

const NOW = 1_700_000_000_000;

function explicitRow(): SettingsRow {
  return {
    ...defaultSettingsRow(NOW),
    timezone: 'UTC',
    day_start_hour: 6,
    theme: 'light',
    desired_retention: 0.9,
    learning_steps: '1m 10m',
    relearning_steps: '10m',
    maximum_interval: 36500,
    enable_fuzz: 1,
    new_per_day: 20,
    reviews_per_day: 200,
    bury_siblings: 1,
    leech_threshold: 8,
    leech_action: 'tag_and_suspend',
    mcp_notes_as_draft: 1
  };
}

describe('settings tabs and retention mapping', () => {
  it('parses known tabs and falls back to general', () => {
    expect(parseSettingsTab('devices')).toBe('devices');
    expect(parseSettingsTab('tokens')).toBe('tokens');
    expect(parseSettingsTab('unknown')).toBe('general');
    expect(parseSettingsTab(null)).toBe('general');
  });

  it('maps the three-review-frequency levels to FSRS retention', () => {
    expect(retentionFromFrequency('rare')).toBe(0.85);
    expect(retentionFromFrequency('normal')).toBe(0.9);
    expect(retentionFromFrequency('often')).toBe(0.94);

    expect(frequencyFromRetention(0.85)).toBe('rare');
    expect(frequencyFromRetention(0.9)).toBe('normal');
    expect(frequencyFromRetention(0.94)).toBe('often');
    expect(frequencyFromRetention(0.86)).toBe('rare');
    expect(frequencyFromRetention(Number.NaN)).toBe('normal');
  });
});

describe('settings validation (C 2·3절)', () => {
  it('accepts a valid form', () => {
    const result = validateSettingsForm(settingsFormFromRow(explicitRow()));
    expect(result.errors).toEqual({});
    expect(result.warnings).toEqual([]);
  });

  it('validates timezone, integer fields and step syntax', () => {
    const form = {
      ...settingsFormFromRow(explicitRow()),
      timezone: 'Mars/Olympus',
      newPerDay: '1.5',
      reviewsPerDay: 'abc',
      maximumInterval: '2.5',
      leechThreshold: '0.5',
      learningSteps: '1 minute'
    };
    const { errors } = validateSettingsForm(form);
    expect(errors.timezone).toContain('알 수 없는');
    expect(errors.newPerDay).toBeDefined();
    expect(errors.reviewsPerDay).toBeDefined();
    expect(errors.maximumInterval).toBeDefined();
    expect(errors.leechThreshold).toBeDefined();
    expect(errors.learningSteps).toBeDefined();

    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('Asia/Seoul')).toBe(true);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone('Not/A_Zone')).toBe(false);
  });

  it('accepts minimum boundary and large values without an upper bound', () => {
    const form = {
      ...settingsFormFromRow(explicitRow()),
      newPerDay: '0',
      reviewsPerDay: '0',
      maximumInterval: '1',
      leechThreshold: '1'
    };
    expect(validateSettingsForm(form).errors).toEqual({});

    const large = {
      ...settingsFormFromRow(explicitRow()),
      newPerDay: '100000',
      reviewsPerDay: '999999',
      maximumInterval: '36501',
      leechThreshold: '10000'
    };
    expect(validateSettingsForm(large).errors).toEqual({});

    expect(
      validateSettingsForm({
        ...settingsFormFromRow(explicitRow()),
        newPerDay: '1e3'
      }).errors.newPerDay
    ).toBeDefined();
  });

  it('rejects integers below the C 2절 minimums', () => {
    const { errors } = validateSettingsForm({
      ...settingsFormFromRow(explicitRow()),
      newPerDay: '-1',
      reviewsPerDay: '-1',
      maximumInterval: '0',
      leechThreshold: '0'
    });
    expect(errors.newPerDay).toContain('0 이상의 정수');
    expect(errors.reviewsPerDay).toContain('0 이상의 정수');
    expect(errors.maximumInterval).toContain('1 이상의 정수');
    expect(errors.leechThreshold).toContain('1 이상의 정수');
  });

  it('rejects integers outside the safe integer range', () => {
    const unsafe = '9007199254740992';
    const errors = validateSettingsForm({
      ...settingsFormFromRow(explicitRow()),
      newPerDay: unsafe,
      reviewsPerDay: unsafe,
      maximumInterval: unsafe,
      leechThreshold: unsafe
    }).errors;
    expect(errors.newPerDay).toBeDefined();
    expect(errors.reviewsPerDay).toBeDefined();
    expect(errors.maximumInterval).toBeDefined();
    expect(errors.leechThreshold).toBeDefined();

    const maxSafe = '9007199254740991';
    expect(
      validateSettingsForm({
        ...settingsFormFromRow(explicitRow()),
        newPerDay: maxSafe,
        reviewsPerDay: maxSafe,
        maximumInterval: maxSafe,
        leechThreshold: maxSafe
      }).errors
    ).toEqual({});
  });

  it('rejects empty learning and relearning steps', () => {
    const { errors } = validateSettingsForm({
      ...settingsFormFromRow(explicitRow()),
      learningSteps: '',
      relearningSteps: '   '
    });
    expect(errors.learningSteps).toContain('하나 이상');
    expect(errors.relearningSteps).toContain('하나 이상');
  });

  it('warns when a learning or relearning step is one day or longer', () => {
    expect(hasLongStep('1m 10m')).toBe(false);
    expect(hasLongStep('23h')).toBe(false);
    expect(hasLongStep('1d')).toBe(true);
    expect(hasLongStep('24h')).toBe(true);
    expect(hasLongStep('1440m')).toBe(true);

    const form = {
      ...settingsFormFromRow(explicitRow()),
      learningSteps: '10m 1d',
      relearningSteps: '24h'
    };
    const { errors, warnings } = validateSettingsForm(form);
    expect(errors).toEqual({});
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('학습 단계');
    expect(warnings[1]).toContain('재학습 단계');
  });
});

describe('settings patch building', () => {
  it('returns only changed fields with row boolean conversions and normalized steps', () => {
    const row = explicitRow();
    const baseline = settingsFormFromRow(row);
    const form = {
      ...baseline,
      timezone: '  Asia/Seoul ',
      dayStartHour: 7,
      frequency: 'often' as const,
      newPerDay: '35',
      reviewsPerDay: '0',
      learningSteps: ' 1m   10m ',
      relearningSteps: '20m',
      maximumInterval: '1000',
      enableFuzz: false,
      burySiblings: false,
      leechThreshold: '6',
      leechAction: 'tag_only' as const,
      mcpNotesAsDraft: false
    };

    expect(buildSettingsPatch(baseline, form)).toEqual({
      timezone: 'Asia/Seoul',
      day_start_hour: 7,
      desired_retention: 0.94,
      new_per_day: 35,
      reviews_per_day: 0,
      relearning_steps: '20m',
      maximum_interval: 1000,
      enable_fuzz: 0,
      bury_siblings: 0,
      leech_threshold: 6,
      leech_action: 'tag_only',
      mcp_notes_as_draft: 0
    });
  });

  it('returns an empty patch when nothing changed', () => {
    const row = explicitRow();
    const form = settingsFormFromRow(row);
    expect(buildSettingsPatch(form, form)).toEqual({});
    expect(settingsFormsEqual(form, defaultSettingsForm())).toBe(false);
    expect(normalizeSteps(' 10m   1h ')).toBe('10m 1h');
  });

  it('does not overwrite an untouched non-standard retention value', () => {
    const row = { ...explicitRow(), desired_retention: 0.86 };
    const baseline = settingsFormFromRow(row);
    const form = { ...baseline, newPerDay: '25' };
    expect(buildSettingsPatch(baseline, form)).toEqual({ new_per_day: 25 });
  });
});

describe('external row merging into the form baseline', () => {
  it('merges incoming values into untouched fields while keeping user edits', () => {
    const baseline = settingsFormFromRow(explicitRow());
    const current = { ...baseline, newPerDay: '35' };
    const incoming = { ...baseline, timezone: 'Europe/Berlin', newPerDay: '30' };
    const merged = mergeSettingsForm(current, baseline, incoming);

    expect(merged.timezone).toBe('Europe/Berlin');
    expect(merged.newPerDay).toBe('35');
    expect(settingsFormsEqual(merged, incoming)).toBe(false);
    expect(buildSettingsPatch(incoming, merged)).toEqual({ new_per_day: 35 });
  });
});

describe('device labels and formatting', () => {
  it('derives the default local name from the User-Agent', () => {
    expect(localDeviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe('iPhone');
    expect(localDeviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('Mac');
    expect(localDeviceName('Mozilla/5.0 (Linux; Android 15)')).toBe('Android');
    expect(localDeviceName('')).toBe('기기');
  });

  it('formats bytes, storage usage and persisted storage labels', () => {
    expect(formatBytes(0)).toBe('0B');
    expect(formatBytes(500 * 1024 * 1024)).toBe('500MB');
    expect(formatBytes(1024 * 1024)).toBe('1MB');
    expect(formatBytes(null)).toBe('확인할 수 없음');
    expect(storageUsageLabel(false, null, null)).toBe('지원하지 않음');
    expect(storageUsageLabel(true, 1024 * 1024, 100 * 1024 * 1024)).toBe('1MB / 100MB');
    expect(persistedStorageLabel('persisted')).toBe('지속 저장 사용 중');
    expect(persistedStorageLabel('not_persisted')).toBe('지속 저장 미요청');
    expect(persistedStorageLabel('unsupported')).toBe('지원하지 않음');
    expect(persistedStorageLabel('unknown')).toBe('확인 중');
  });

  it('formats clock offsets and short hashes', () => {
    expect(formatClockOffset(0)).toBe('없음');
    expect(formatClockOffset(90_000)).toContain('기기 시계가 빠름');
    expect(formatClockOffset(-120_000)).toContain('-2.0분');
    expect(formatClockOffset(500)).toBe('+500ms (기기 시계가 빠름)');
    expect(shortSha('a'.repeat(64))).toBe('aaaaaaaaaa…');
  });
});

describe('settings interaction helpers', () => {
  it('maps tablist keys to wrapped tab indexes and ignores other keys', () => {
    expect(settingsTabIndexForKey('ArrowRight', 4)).toBe(0);
    expect(settingsTabIndexForKey('ArrowLeft', 0)).toBe(4);
    expect(settingsTabIndexForKey('Home', 3)).toBe(0);
    expect(settingsTabIndexForKey('End', 1)).toBe(4);
    expect(settingsTabIndexForKey('Enter', 2)).toBeNull();
  });

  it('formats pending snapshots and sync result messages', () => {
    expect(pendingSnapshotSignature({ changes: 2, media: 1 })).toBe('2:1');
    expect(syncResultMessage('idle', false)).toBe('동기화했습니다.');
    expect(syncResultMessage('offline', true)).toBe('오프라인 상태입니다.');
    expect(syncResultMessage('idle', false)).not.toBe('오프라인 상태입니다.');
    expect(syncResultMessage('syncing', false)).toBe('오프라인 상태입니다.');
    expect(syncResultMessage('auth_required', true)).toBe('다시 로그인이 필요합니다.');
    expect(syncResultMessage('device_revoked', true)).toBe('이 기기는 폐기되었습니다.');
    expect(syncResultMessage('upgrade_required', true)).toBe('앱 업데이트가 필요합니다.');
    expect(syncResultMessage('device_changed', true)).toBe('기기 변경 확인이 필요합니다.');
    expect(syncResultMessage('error', true)).toBe('동기화하지 못했습니다.');
  });
});
