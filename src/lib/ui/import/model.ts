/**
 * P06 import flow model (H P06, D 5절, E 2절 "임포트 API").
 *
 * Pure helpers for the four-step state machine, local option loading,
 * header-based automatic mapping, mapping validation and Korean error
 * messages. The Svelte screen keeps only view state and API calls.
 */
import type {
  DeckRow,
  NoteTypeRow,
  NoteTypeVersionRow,
  OutboxRow
} from '../../client/db/tables.js';
import { isBuiltinNoteTypeId } from '../../core/notetype/builtins.js';
import { normalizeTag } from '../../core/text/normalize.js';
import {
  IMPORT_FILENAME_MAX_LENGTH,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_SAMPLE_ROWS
} from '../../shared/limits.js';
import type { NoteTypeDefinition, NoteTypeField } from '../../shared/types.js';
import { definitionOfVersion, versionNumber } from '../notetypes/model.js';
import { ImportApiError } from './contract.js';
import type {
  ColumnMap,
  DelimiterChoice,
  DuplicateMode,
  ImportColumn,
  ImportOptions,
  PreviewResult,
  PreviewRow,
  PreviewRowError,
  RunResult,
  UploadResult
} from './contract.js';

export const IMPORT_LIMITS = {
  maxBytes: IMPORT_MAX_BYTES,
  maxRows: IMPORT_MAX_ROWS,
  maxColumns: IMPORT_MAX_COLUMNS,
  previewRows: IMPORT_SAMPLE_ROWS,
  maxFilenameLength: IMPORT_FILENAME_MAX_LENGTH
} as const;

function formatLimitCount(value: number): string {
  return new Intl.NumberFormat('ko-KR', {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(value);
}

function formatLimitBytes(value: number): string {
  if (value >= 1024 * 1024 && value % (1024 * 1024) === 0) {
    return `${value / (1024 * 1024)}MB`;
  }
  if (value >= 1024 && value % 1024 === 0) return `${value / 1024}KB`;
  return `${value}B`;
}

export const IMPORT_LIMIT_LABELS = {
  bytes: formatLimitBytes(IMPORT_MAX_BYTES),
  rows: formatLimitCount(IMPORT_MAX_ROWS),
  columns: formatLimitCount(IMPORT_MAX_COLUMNS),
  filenameLength: String(IMPORT_FILENAME_MAX_LENGTH)
} as const;

export const IMPORT_ERROR_MESSAGES = {
  fileTooLarge: `파일 크기가 ${IMPORT_LIMIT_LABELS.bytes}를 넘습니다. 최대 ${IMPORT_LIMIT_LABELS.bytes}·${IMPORT_LIMIT_LABELS.rows} 행·${IMPORT_LIMIT_LABELS.columns}개 열까지 가져올 수 있습니다.`,
  tooLarge: `파일 크기·행·열이 제한을 넘었습니다. 최대 ${IMPORT_LIMIT_LABELS.bytes}·${IMPORT_LIMIT_LABELS.rows} 행·${IMPORT_LIMIT_LABELS.columns}개 열까지 가져올 수 있습니다.`,
  tooLargeBytes: `파일 크기가 ${IMPORT_LIMIT_LABELS.bytes}를 넘습니다. ${IMPORT_LIMIT_LABELS.bytes} 이하 파일을 선택해 주세요.`,
  tooLargeRows: `행이 ${IMPORT_LIMIT_LABELS.rows} 개를 넘습니다. ${IMPORT_LIMIT_LABELS.rows} 행 이하로 나눠 가져와 주세요.`,
  tooLargeColumns: `열이 ${IMPORT_LIMIT_LABELS.columns}개를 넘습니다. ${IMPORT_LIMIT_LABELS.columns}개 이하로 나눠 가져와 주세요.`,
  encoding: 'UTF-8 인코딩이 아닙니다. 파일을 UTF-8(BOM 허용)로 저장한 뒤 다시 시도하세요.',
  mapping: '열 매핑을 확인해 주세요. 같은 필드 중복 연결이나 필수 필드 누락이 있습니다.',
  unknownDeck:
    '대상 덱을 찾을 수 없습니다. 덱이 삭제되었을 수 있으니 동기화한 뒤 다시 선택해 주세요.',
  unknownNotetype: '노트 유형을 찾을 수 없습니다. 동기화한 뒤 다시 선택해 주세요.',
  archivedNotetype: '보관된 노트 유형입니다. 동기화한 뒤 다른 노트 유형을 선택해 주세요.',
  unknownVersion: '노트 유형 버전을 찾을 수 없습니다. 동기화한 뒤 다시 선택해 주세요.',
  noteValidation: '노트 값 검증에 실패했습니다. 미리보기의 오류 행을 확인해 주세요.',
  invalidFilename: `파일 이름이 올바르지 않습니다. ${IMPORT_LIMIT_LABELS.filenameLength}자 이하의 제어문자가 없는 이름으로 다시 선택해 주세요.`,
  versionConflict: '노트 유형 버전이 변경되었습니다. 다시 매핑하고 미리보기를 받아 주세요.',
  versionConflictSync:
    '노트 유형 버전이 변경되었습니다. 먼저 동기화한 뒤 다시 매핑하고 미리보기를 받아 주세요.',
  alreadyDone: '이미 실행을 마친 임포트 작업입니다. 새 파일을 선택해 주세요.',
  network: '서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.'
} as const;

export type ImportStep = 'file' | 'settings' | 'preview' | 'result';

export const IMPORT_STEPS: readonly { id: ImportStep; label: string }[] = [
  { id: 'file', label: '파일 선택' },
  { id: 'settings', label: '설정' },
  { id: 'preview', label: '미리보기' },
  { id: 'result', label: '결과' }
];

export type ImportStepEvent =
  | 'upload_success'
  | 'preview_success'
  | 'run_success'
  | 'back_to_file'
  | 'back_to_settings'
  | 'conflict'
  | 'reset';

/** Explicit stage transition table for P06 (H P06 4단계). */
export function transitionImportStep(step: ImportStep, event: ImportStepEvent): ImportStep {
  switch (event) {
    case 'upload_success':
      return step === 'file' || step === 'settings' ? 'settings' : step;
    case 'preview_success':
      return step === 'settings' ? 'preview' : step;
    case 'run_success':
      return step === 'preview' ? 'result' : step;
    case 'back_to_settings':
      return step === 'preview' || step === 'settings' ? 'settings' : step;
    case 'back_to_file':
      return step === 'settings' || step === 'file' ? 'file' : step;
    case 'conflict':
      return step === 'preview' || step === 'settings' ? 'settings' : step;
    case 'reset':
      return 'file';
  }
}

export function validateLocalFile(file: { name?: string; size: number }): string {
  if (file.size > IMPORT_LIMITS.maxBytes) {
    return IMPORT_ERROR_MESSAGES.fileTooLarge;
  }
  return '';
}

/** User-facing mapping of contract HTTP/network failures. */
export function importErrorMessage(
  error: unknown,
  fallback = '요청을 처리하지 못했습니다.'
): string {
  if (!error || typeof error !== 'object') return fallback;
  const apiError = error as ImportApiError;
  if (apiError.name !== 'ImportApiError') {
    return error instanceof Error && error.message ? error.message : fallback;
  }
  if (apiError.offline || apiError.status === 0) {
    return IMPORT_ERROR_MESSAGES.network;
  }
  if (apiError.status === 401) {
    return '로그인이 필요합니다. 다시 로그인해 주세요.';
  }
  if (apiError.status === 403) {
    return '권한이 없습니다. 다시 로그인해 주세요.';
  }
  if (apiError.status === 404) {
    return '임포트 작업을 찾을 수 없습니다. 파일을 다시 선택해 주세요.';
  }
  if (apiError.status === 409) {
    if (apiError.details?.reason === 'already_done') {
      return IMPORT_ERROR_MESSAGES.alreadyDone;
    }
    return IMPORT_ERROR_MESSAGES.versionConflict;
  }
  if (apiError.status === 413) {
    const reason = apiError.details?.reason;
    if (reason === 'rows') return IMPORT_ERROR_MESSAGES.tooLargeRows;
    if (reason === 'columns') return IMPORT_ERROR_MESSAGES.tooLargeColumns;
    if (reason === 'bytes') return IMPORT_ERROR_MESSAGES.tooLargeBytes;
    return IMPORT_ERROR_MESSAGES.tooLarge;
  }
  if (apiError.status === 422 || apiError.status === 400) {
    const details = apiError.details;
    const reason = typeof details?.reason === 'string' ? details.reason : null;
    if (reason === 'encoding') return IMPORT_ERROR_MESSAGES.encoding;
    if (reason === 'invalid_mapping') return IMPORT_ERROR_MESSAGES.mapping;
    if (reason === 'unknown_deck') return IMPORT_ERROR_MESSAGES.unknownDeck;
    if (reason === 'unknown_notetype') return IMPORT_ERROR_MESSAGES.unknownNotetype;
    if (reason === 'archived_notetype') return IMPORT_ERROR_MESSAGES.archivedNotetype;
    if (reason === 'unknown_version') return IMPORT_ERROR_MESSAGES.unknownVersion;
    if (reason === 'note_validation') return IMPORT_ERROR_MESSAGES.noteValidation;
    if (reason?.includes('filename')) return IMPORT_ERROR_MESSAGES.invalidFilename;
    if (apiError.status === 422 && details && 'filename' in details) {
      return IMPORT_ERROR_MESSAGES.invalidFilename;
    }
    return fallback;
  }
  if (apiError.status >= 500) {
    return '서버에 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.';
  }
  return fallback;
}

/** Error details useful for version conflicts (`details.current_version_id`). */
export function conflictCurrentVersionId(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const apiError = error as ImportApiError;
  if (apiError.name !== 'ImportApiError' || apiError.status !== 409) return null;
  const value = apiError.details?.current_version_id;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function isVersionConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const apiError = error as ImportApiError;
  return (
    apiError.name === 'ImportApiError' &&
    apiError.status === 409 &&
    apiError.details?.reason !== 'already_done'
  );
}

/** 422 mapping validation failure (missing/duplicate fields or column count mismatch). */
export function isMappingValidationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const apiError = error as ImportApiError;
  if (apiError.name !== 'ImportApiError' || apiError.status !== 422) return false;
  return apiError.details?.reason === 'invalid_mapping';
}

/** User-facing sync result messages (F 6절, J 6절). */
export function syncStateMessage(state: string): string {
  switch (state) {
    case 'idle':
      return '동기화했습니다.';
    case 'offline':
      return '오프라인 상태라 동기화하지 못했습니다.';
    case 'auth_required':
      return '로그인이 필요합니다. 다시 로그인해 주세요.';
    case 'device_revoked':
      return '이 기기는 폐기되었습니다. 다시 로그인해 주세요.';
    case 'device_changed':
      return '기기 변경 확인이 필요합니다.';
    case 'upgrade_required':
      return '앱 업데이트가 필요합니다. 새로고침해 주세요.';
    case 'syncing':
      return '동기화가 아직 끝나지 않았습니다. 잠시 뒤 다시 시도해 주세요.';
    default:
      return '동기화하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  }
}

/** Result screen notice when moving to notes after a non-idle pull (F 6절). */
export function notesNavigationMessage(state: string): string | null {
  if (state === 'idle') return null;
  return `${syncStateMessage(state)} 아직 동기화되지 않아 노트가 안 보일 수 있습니다.`;
}

export const DELIMITER_OPTIONS: readonly { id: DelimiterChoice; label: string }[] = [
  { id: 'auto', label: '자동 감지' },
  { id: 'tab', label: '탭' },
  { id: 'comma', label: '쉼표' },
  { id: 'semicolon', label: '세미콜론' },
  { id: 'pipe', label: '파이프' }
];

export function decodeDelimiterChoice(value: string): DelimiterChoice {
  return DELIMITER_OPTIONS.some((option) => option.id === value)
    ? (value as DelimiterChoice)
    : 'auto';
}

export function cloneColumnMaps(source: readonly ColumnMap[]): ColumnMap[] {
  return source.map((item) =>
    item.kind === 'field'
      ? { kind: 'field' as const, field_id: item.field_id }
      : item.kind === 'tags'
        ? { kind: 'tags' as const }
        : { kind: 'ignore' as const }
  );
}

export function parseMappingValue(value: string, definition: NoteTypeDefinition | null): ColumnMap {
  if (value === 'tags') return { kind: 'tags' };
  if (value === 'ignore') return { kind: 'ignore' };
  if (value.startsWith('field:')) {
    const fieldId = value.slice('field:'.length);
    if (definition?.fields.some((field) => field.id === fieldId)) {
      return { kind: 'field', field_id: fieldId };
    }
  }
  return { kind: 'ignore' };
}

/** Initial column mapping for an uploaded file (server suggestion when it matches the selection). */
export function mappingForUpload(
  response: Pick<UploadResult, 'notetype_id' | 'version_id' | 'columns' | 'suggested_mapping'>,
  typeId: string,
  versionId: string,
  definition: NoteTypeDefinition | null
): ColumnMap[] {
  if (definition && response.notetype_id === typeId && response.version_id === versionId) {
    const suggested = normalizeSuggestedMapping(
      response.suggested_mapping,
      response.columns,
      definition
    );
    if (suggested) return suggested;
  }
  return autoMapColumns({
    columns: response.columns,
    definition,
    typeId
  });
}

export function isRetryableUploadError(error: unknown): boolean {
  return (
    error instanceof ImportApiError && (error.offline || error.status === 0 || error.status >= 500)
  );
}

export const DUPLICATE_OPTIONS: readonly {
  id: DuplicateMode;
  label: string;
  hint: string;
}[] = [
  {
    id: 'skip',
    label: '건너뜀',
    hint: '같은 노트 유형의 기존 노트나 앞선 행과 중복이면 건너뜁니다.'
  },
  { id: 'add', label: '새로 추가', hint: '중복이어도 새 노트로 추가합니다.' }
];

export interface LocalImportVersionOption {
  id: string;
  label: string;
  definition: NoteTypeDefinition | null;
  isCurrent: boolean;
  synced: boolean;
}

export interface LocalImportTypeOption {
  id: string;
  name: string;
  currentVersionId: string;
  synced: boolean;
  versions: LocalImportVersionOption[];
}

export interface LocalImportDeckOption {
  id: string;
  label: string;
  group: string | null;
  synced: boolean;
}

export interface LocalImportOptions {
  types: LocalImportTypeOption[];
  decks: LocalImportDeckOption[];
}

/**
 * Builds selectable types/versions/decks from the IndexedDB copy. Only rows
 * the server has (server_seq > 0 and no pending outbox op) may be imported
 * (E 2절 임포트 API, F 4절).
 */
export function buildLocalImportOptions(input: {
  types: readonly NoteTypeRow[];
  versions: readonly NoteTypeVersionRow[];
  decks: readonly DeckRow[];
  outbox: readonly OutboxRow[];
}): LocalImportOptions {
  const pendingNoteTypes = new Set(
    input.outbox.filter((row) => row.entity === 'note_type').map((row) => row.entity_id)
  );
  const pendingDecks = new Set(
    input.outbox.filter((row) => row.entity === 'deck').map((row) => row.entity_id)
  );

  const builtinOrder = new Map(
    ['basic', 'reversed', 'cloze', 'type'].map((id, index) => [id, index])
  );
  const types = input.types
    .filter((row) => row.deleted_at === null && row.archived_at === null)
    .map((row): LocalImportTypeOption => {
      const synced = row.server_seq > 0 && !pendingNoteTypes.has(row.id);
      const typeVersions = input.versions.filter((version) => version.type_id === row.id);
      // H P06: only the current version can be selected for import.
      const currentVersion = typeVersions.find((version) => version.id === row.current_version_id);
      const versions = currentVersion
        ? [
            {
              id: currentVersion.id,
              label: `v${versionNumber(typeVersions, currentVersion.id)} (현재)`,
              definition: definitionOfVersion(currentVersion),
              isCurrent: true,
              synced: synced && currentVersion.server_seq > 0
            } satisfies LocalImportVersionOption
          ]
        : [];
      return {
        id: row.id,
        name: row.name,
        currentVersionId: row.current_version_id,
        synced,
        versions
      };
    })
    .sort((left, right) => {
      const leftBuiltin = isBuiltinNoteTypeId(left.id);
      const rightBuiltin = isBuiltinNoteTypeId(right.id);
      if (leftBuiltin !== rightBuiltin) return leftBuiltin ? -1 : 1;
      if (leftBuiltin && rightBuiltin) {
        return (builtinOrder.get(left.id) ?? 99) - (builtinOrder.get(right.id) ?? 99);
      }
      return left.name.localeCompare(right.name, 'ko');
    });

  const decks = input.decks
    .filter((row) => row.deleted_at === null)
    .map((row): LocalImportDeckOption => ({
      id: row.id,
      label: row.group_name ? `${row.group_name} / ${row.name}` : row.name,
      group: row.group_name,
      synced: row.server_seq > 0 && !pendingDecks.has(row.id)
    }))
    .sort((left, right) => left.label.localeCompare(right.label, 'ko'));

  return { types, decks };
}

/** D 5절 required fields for row errors and mapping completion. */
export function importRequiredFieldIds(typeId: string, definition: NoteTypeDefinition): string[] {
  if (typeId === 'basic' || typeId === 'reversed') return ['front'];
  if (typeId === 'type') return ['front', 'answer'];
  if (typeId === 'cloze') return ['text'];
  return definition.fields.filter((field) => field.required).map((field) => field.id);
}

const BUILTIN_FIELD_ALIASES: Record<string, readonly string[]> = {
  front: ['front', '앞면'],
  back: ['back', '뒷면'],
  memo: ['memo', '메모'],
  text: ['text', '내용'],
  answer: ['answer', '정답']
};

const TAG_HEADERS = new Set(['tag', 'tags', '태그']);

function normalizeHeader(header: string | null): string {
  if (header === null) return '';
  return header.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Auto mapping from column headers (D 5절). Built-in types additionally accept
 * their common English field ids; custom types only match the unique display
 * name. Tag headers map to the tags column.
 */
export function autoMapColumns(input: {
  columns: readonly ImportColumn[];
  definition: NoteTypeDefinition | null;
  typeId: string;
}): ColumnMap[] {
  if (!input.definition) {
    return input.columns.map(() => ({ kind: 'ignore' }));
  }
  const builtin = isBuiltinNoteTypeId(input.typeId);
  const aliasToFields = new Map<string, Set<string>>();
  const addAlias = (alias: string, fieldId: string) => {
    const key = normalizeHeader(alias);
    if (!key) return;
    const set = aliasToFields.get(key) ?? new Set<string>();
    set.add(fieldId);
    aliasToFields.set(key, set);
  };
  for (const field of input.definition.fields) {
    addAlias(field.name, field.id);
    if (builtin) {
      addAlias(field.id, field.id);
      for (const alias of BUILTIN_FIELD_ALIASES[field.id] ?? []) addAlias(alias, field.id);
    }
  }

  return input.columns.map((column): ColumnMap => {
    const header = normalizeHeader(column.header);
    if (!header) return { kind: 'ignore' };
    if (TAG_HEADERS.has(header)) return { kind: 'tags' };
    const fields = aliasToFields.get(header);
    if (!fields || fields.size !== 1) return { kind: 'ignore' };
    const fieldId = [...fields][0]!;
    return { kind: 'field', field_id: fieldId };
  });
}

/** Validates contract `suggested_mapping` against the current parsed columns/definition. */
export function normalizeSuggestedMapping(
  raw: unknown,
  columns: readonly ImportColumn[],
  definition: NoteTypeDefinition | null
): ColumnMap[] | null {
  if (!definition || !Array.isArray(raw) || raw.length !== columns.length) return null;
  const fieldIds = new Set(definition.fields.map((field) => field.id));
  const result: ColumnMap[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const value = item as Record<string, unknown>;
    if (value.kind === 'tags') {
      result.push({ kind: 'tags' });
    } else if (value.kind === 'ignore') {
      result.push({ kind: 'ignore' });
    } else if (value.kind === 'field' && typeof value.field_id === 'string') {
      if (!fieldIds.has(value.field_id)) return null;
      result.push({ kind: 'field', field_id: value.field_id });
    } else {
      return null;
    }
  }
  return result;
}

export function mappingEquals(left: ColumnMap | undefined, right: ColumnMap | undefined): boolean {
  if (!left || !right) return false;
  if (left.kind !== right.kind) return false;
  if (left.kind === 'field' && right.kind === 'field') {
    return left.field_id === right.field_id;
  }
  return true;
}

export type MappingIssueCode =
  'no_definition' | 'length' | 'invalid' | 'unknown_field' | 'duplicate_field' | 'missing_required';

export interface MappingIssue {
  code: MappingIssueCode;
  message: string;
  fieldId?: string;
}

export function validateMapping(input: {
  columns: readonly ImportColumn[];
  mapping: readonly ColumnMap[];
  definition: NoteTypeDefinition | null;
  typeId: string;
}): MappingIssue[] {
  const issues: MappingIssue[] = [];
  if (!input.definition) {
    return [{ code: 'no_definition', message: '노트 유형 정의를 불러오지 못했습니다.' }];
  }
  if (input.mapping.length !== input.columns.length) {
    issues.push({
      code: 'length',
      message: '열 매핑 개수가 파일의 열 수와 다릅니다. 파일을 다시 확인해 주세요.'
    });
  }
  const fieldsById = new Map(input.definition.fields.map((field) => [field.id, field]));
  const mappedFieldIds = new Set<string>();
  const seenFieldIds = new Set<string>();
  const duplicateFieldIds = new Set<string>();

  for (const item of input.mapping) {
    if (!item || typeof item !== 'object') {
      issues.push({ code: 'invalid', message: '열 매핑 값이 올바르지 않습니다.' });
      continue;
    }
    if (item.kind === 'ignore' || item.kind === 'tags') continue;
    if (item.kind !== 'field' || typeof item.field_id !== 'string') {
      issues.push({ code: 'invalid', message: '열 매핑 값이 올바르지 않습니다.' });
      continue;
    }
    if (!fieldsById.has(item.field_id)) {
      issues.push({
        code: 'unknown_field',
        message: `이 노트 유형에 없는 필드입니다: ${item.field_id}`,
        fieldId: item.field_id
      });
      continue;
    }
    if (seenFieldIds.has(item.field_id)) duplicateFieldIds.add(item.field_id);
    seenFieldIds.add(item.field_id);
    mappedFieldIds.add(item.field_id);
  }

  for (const fieldId of duplicateFieldIds) {
    const field = fieldsById.get(fieldId);
    issues.push({
      code: 'duplicate_field',
      message: `같은 필드를 두 번 연결할 수 없습니다: ${field?.name ?? fieldId}`,
      fieldId
    });
  }

  const requiredIds = new Set(importRequiredFieldIds(input.typeId, input.definition));
  for (const field of input.definition.fields) {
    if (!requiredIds.has(field.id) || mappedFieldIds.has(field.id)) continue;
    issues.push({
      code: 'missing_required',
      message: `필수 필드를 연결하세요: ${field.name}`,
      fieldId: field.id
    });
  }

  return issues;
}

/** Splits the common tags input on whitespace, commas or semicolons (B 3절 tags). */
export function parseCommonTags(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[\s,;]+/)
        .map(normalizeTag)
        .filter((tag) => tag.length > 0)
    )
  ];
}

export function buildImportOptions(input: {
  delimiter: DelimiterChoice;
  hasHeader: boolean;
  typeId: string;
  versionId: string;
  deckId: string;
  tags: readonly string[];
  mapping: readonly ColumnMap[];
  duplicate: DuplicateMode;
}): ImportOptions {
  return {
    delimiter: input.delimiter,
    has_header: input.hasHeader,
    notetype_id: input.typeId,
    version_id: input.versionId,
    deck_id: input.deckId,
    tags: [...input.tags],
    mapping: input.mapping.map((item) =>
      item.kind === 'field'
        ? { kind: 'field' as const, field_id: item.field_id }
        : item.kind === 'tags'
          ? { kind: 'tags' as const }
          : { kind: 'ignore' as const }
    ),
    duplicate: input.duplicate
  };
}

/**
 * J 8절/F 6절: request one pull for the imported notes, then move to P04.
 * Non-idle sync outcomes still navigate but notify the user that the notes may
 * not be visible yet.
 */
export async function openNotesAfterPull(options: {
  pull: () => Promise<unknown>;
  navigate: () => Promise<void> | void;
  notify?: (message: string) => void;
}): Promise<{ state: string; message: string | null }> {
  let state = 'error';
  try {
    const result = await options.pull();
    if (result && typeof result === 'object' && 'state' in result) {
      const value = (result as { state?: unknown }).state;
      if (typeof value === 'string') state = value;
    }
  } catch {
    state = 'error';
  }
  const message = notesNavigationMessage(state);
  if (message) options.notify?.(message);
  await options.navigate();
  return { state, message };
}

export function fieldNameMap(definition: NoteTypeDefinition | null): Map<string, string> {
  return new Map((definition?.fields ?? []).map((field) => [field.id, field.name]));
}

export function fieldRequiredSet(
  typeId: string,
  definition: NoteTypeDefinition | null
): Set<string> {
  if (!definition) return new Set();
  return new Set(importRequiredFieldIds(typeId, definition));
}

export function previewFieldLabel(
  fieldId: string | null,
  fieldNames: ReadonlyMap<string, string>
): string {
  if (!fieldId) return '행';
  return fieldNames.get(fieldId) ?? fieldId;
}

export function previewErrorShort(
  error: PreviewRowError,
  fieldNames: ReadonlyMap<string, string>
): string {
  const field = previewFieldLabel(error.field_id, fieldNames);
  if (error.reason === 'required') return `${field} 누락`;
  if (error.reason === 'no_cards') return '생성 카드 없음';
  return `${field} 오류`;
}

export function previewErrorSentence(
  error: PreviewRowError,
  fieldNames: ReadonlyMap<string, string>
): string {
  const field = previewFieldLabel(error.field_id, fieldNames);
  if (error.reason === 'required') return `${field}에 값이 없습니다.`;
  if (error.reason === 'no_cards') return '생성되는 카드가 없습니다.';
  return `${field} 값을 확인해 주세요.`;
}

export function previewStatusLabel(
  row: PreviewRow,
  fieldNames: ReadonlyMap<string, string>
): string {
  if (row.action === 'add') return '추가';
  if (row.action === 'skip') return '중복 · 건너뜀';
  const reasons = row.errors.map((error) => previewErrorShort(error, fieldNames)).join(', ');
  return reasons ? `오류 · ${reasons}` : '오류';
}

export function previewWarningText(warning: string): string {
  const [kind, count] = warning.split(':');
  if (kind === 'missing_columns') return `열 ${count}개 부족`;
  if (kind === 'extra_columns') return `열 ${count}개 무시`;
  return '형식 경고';
}

export function isErrorField(row: PreviewRow, fieldId: string): boolean {
  return row.action === 'error' && row.errors.some((error) => error.field_id === fieldId);
}

export function errorPreviewRows(preview: PreviewResult | null): PreviewRow[] {
  return preview?.rows.filter((row) => row.action === 'error') ?? [];
}

export function totalResultRows(result: RunResult | null): number {
  return result ? result.summary.notes_added + result.summary.skipped + result.summary.errors : 0;
}

export type { NoteTypeField };
