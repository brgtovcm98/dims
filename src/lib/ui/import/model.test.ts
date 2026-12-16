import { describe, expect, it } from 'vitest';
import { BUILTIN_NOTE_TYPES } from '#lib/core/notetype/index.js';
import type { DeckRow, NoteTypeRow, NoteTypeVersionRow, OutboxRow } from '#lib/client/db/tables.js';
import { IMPORT_MAX_BYTES, IMPORT_MAX_COLUMNS, IMPORT_MAX_ROWS } from '#lib/shared/limits.js';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import { ImportApiError, type ColumnMap, type ImportColumn } from './contract.js';
import {
  autoMapColumns,
  buildLocalImportOptions,
  conflictCurrentVersionId,
  IMPORT_ERROR_MESSAGES,
  IMPORT_LIMIT_LABELS,
  importErrorMessage,
  importRequiredFieldIds,
  isMappingValidationError,
  isVersionConflict,
  normalizeSuggestedMapping,
  notesNavigationMessage,
  openNotesAfterPull,
  parseCommonTags,
  syncStateMessage,
  transitionImportStep,
  validateLocalFile,
  validateMapping
} from './model.js';

function isAlreadyDoneError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const apiError = error as ImportApiError;
  return (
    apiError.name === 'ImportApiError' &&
    apiError.status === 409 &&
    apiError.details?.reason === 'already_done'
  );
}

const NOW = 1_700_000_000_000;

function basicDefinition(): NoteTypeDefinition {
  return BUILTIN_NOTE_TYPES[0]!.definition;
}

function customDefinition(): NoteTypeDefinition {
  return {
    fields: [
      { id: 'f-word', name: '단어', kind: 'markdown', required: true },
      { id: 'f-meaning', name: '뜻', kind: 'markdown', required: false }
    ],
    sort_field_id: 'f-word',
    templates: [
      {
        id: 't-1',
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: 'f-word', style: 'body' }],
        back: [{ field_id: 'f-meaning', style: 'body' }]
      }
    ],
    css: ''
  };
}

function columns(headers: Array<string | null>): ImportColumn[] {
  return headers.map((header, index) => ({ index, header }));
}

describe('P06 import step state machine', () => {
  it('advances file → settings → preview → result and allows going back', () => {
    expect(transitionImportStep('file', 'upload_success')).toBe('settings');
    expect(transitionImportStep('settings', 'preview_success')).toBe('preview');
    expect(transitionImportStep('preview', 'run_success')).toBe('result');
    expect(transitionImportStep('preview', 'back_to_settings')).toBe('settings');
    expect(transitionImportStep('settings', 'back_to_file')).toBe('file');
    expect(transitionImportStep('preview', 'conflict')).toBe('settings');
    expect(transitionImportStep('result', 'reset')).toBe('file');
  });

  it('ignores out-of-order events', () => {
    expect(transitionImportStep('file', 'preview_success')).toBe('file');
    expect(transitionImportStep('settings', 'run_success')).toBe('settings');
    expect(transitionImportStep('result', 'back_to_settings')).toBe('result');
    expect(transitionImportStep('preview', 'upload_success')).toBe('preview');
  });
});

describe('mapping validation (D 5절)', () => {
  const def = basicDefinition();
  const cols = columns(['front', 'back']);
  const valid: ColumnMap[] = [
    { kind: 'field', field_id: 'front' },
    { kind: 'field', field_id: 'back' }
  ];

  it('accepts a complete mapping and tags/ignore columns', () => {
    expect(
      validateMapping({ columns: cols, mapping: valid, definition: def, typeId: 'basic' })
    ).toEqual([]);
    expect(
      validateMapping({
        columns: cols,
        mapping: [{ kind: 'field', field_id: 'front' }, { kind: 'tags' }],
        definition: def,
        typeId: 'basic'
      })
    ).toEqual([]);
  });

  it('rejects duplicate field connections and missing required fields', () => {
    const duplicate: ColumnMap[] = [
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'front' }
    ];
    const issues = validateMapping({
      columns: cols,
      mapping: duplicate,
      definition: def,
      typeId: 'basic'
    });
    expect(issues.map((issue) => issue.code)).toContain('duplicate_field');
    expect(issues.some((issue) => issue.message.includes('앞면'))).toBe(true);

    const missing = validateMapping({
      columns: cols,
      mapping: [{ kind: 'ignore' }, { kind: 'field', field_id: 'back' }],
      definition: def,
      typeId: 'basic'
    });
    expect(missing.map((issue) => issue.code)).toContain('missing_required');
    expect(missing.some((issue) => issue.message.includes('앞면'))).toBe(true);
  });

  it('rejects wrong lengths, unknown fields, and revalidates after a definition change', () => {
    expect(
      validateMapping({
        columns: cols,
        mapping: [valid[0]!],
        definition: def,
        typeId: 'basic'
      }).map((issue) => issue.code)
    ).toContain('length');

    expect(
      validateMapping({
        columns: cols,
        mapping: [
          { kind: 'field', field_id: 'f-word' },
          { kind: 'field', field_id: 'front' }
        ],
        definition: customDefinition(),
        typeId: 'custom'
      }).map((issue) => issue.code)
    ).toContain('unknown_field');

    expect(importRequiredFieldIds('type', def)).toEqual(['front', 'answer']);
    expect(importRequiredFieldIds('cloze', def)).toEqual(['text']);
    expect(importRequiredFieldIds('custom', customDefinition())).toEqual(['f-word']);
  });

  it('auto maps built-in aliases and tag headers, and only unique custom display names', () => {
    expect(
      autoMapColumns({
        columns: columns(['앞면', 'Back', 'tag', '메모', 'other']),
        definition: def,
        typeId: 'basic'
      })
    ).toEqual([
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' },
      { kind: 'field', field_id: 'memo' },
      { kind: 'ignore' }
    ]);

    expect(
      autoMapColumns({
        columns: columns(['단어', '뜻', 'f-word']),
        definition: customDefinition(),
        typeId: 'custom'
      })
    ).toEqual([
      { kind: 'field', field_id: 'f-word' },
      { kind: 'field', field_id: 'f-meaning' },
      { kind: 'ignore' }
    ]);
  });

  it('normalizes server suggested mapping only when shape and fields match', () => {
    expect(
      normalizeSuggestedMapping([{ kind: 'field', field_id: 'front' }, { kind: 'tags' }], cols, def)
    ).toEqual([{ kind: 'field', field_id: 'front' }, { kind: 'tags' }]);
    expect(
      normalizeSuggestedMapping(
        [{ kind: 'field', field_id: 'missing' }, { kind: 'ignore' }],
        cols,
        def
      )
    ).toBeNull();
    expect(normalizeSuggestedMapping([{ kind: 'ignore' }], cols, def)).toBeNull();
  });
});

describe('import error messages and local checks', () => {
  it('maps contract errors to Korean guidance', () => {
    expect(
      importErrorMessage(
        new ImportApiError({ status: 413, code: 'payload_too_large', message: 'too large' })
      )
    ).toBe(IMPORT_ERROR_MESSAGES.tooLarge);
    expect(
      importErrorMessage(
        new ImportApiError({
          status: 422,
          code: 'invalid_input',
          message: 'encoding',
          details: { reason: 'encoding' }
        })
      )
    ).toBe(IMPORT_ERROR_MESSAGES.encoding);
    expect(
      importErrorMessage(
        new ImportApiError({
          status: 409,
          code: 'conflict',
          message: 'conflict',
          details: { current_version_id: 'basic@2' }
        })
      )
    ).toBe(IMPORT_ERROR_MESSAGES.versionConflict);
    const conflict = new ImportApiError({
      status: 409,
      code: 'conflict',
      message: 'conflict',
      details: { current_version_id: 'basic@2' }
    });
    expect(conflictCurrentVersionId(conflict)).toBe('basic@2');
    expect(
      importErrorMessage(new ImportApiError({ status: 0, message: 'network', offline: true }))
    ).toBe(IMPORT_ERROR_MESSAGES.network);
    expect(importErrorMessage(new ImportApiError({ status: 404, message: 'missing' }))).toContain(
      '파일을 다시 선택'
    );
    expect(
      isMappingValidationError(
        new ImportApiError({
          status: 422,
          code: 'invalid_input',
          message: 'Invalid column mapping',
          details: { reason: 'invalid_mapping', errors: [{ code: 'mapping_length' }] }
        })
      )
    ).toBe(true);
    expect(
      isMappingValidationError(
        new ImportApiError({
          status: 422,
          code: 'invalid_input',
          message: 'not utf-8',
          details: { reason: 'encoding' }
        })
      )
    ).toBe(false);
    expect(
      isMappingValidationError(
        new ImportApiError({
          status: 422,
          code: 'invalid_input',
          message: 'Import rows failed note validation',
          details: { reason: 'note_validation', errors: [{ index: 0 }] }
        })
      )
    ).toBe(false);
  });

  it('distinguishes 422 reasons, filename, limits and already_done', () => {
    const error422 = (reason: string, extra: Record<string, unknown> = {}) =>
      new ImportApiError({
        status: 422,
        code: 'invalid_input',
        message: reason,
        details: { reason, ...extra }
      });

    expect(importErrorMessage(error422('unknown_deck'))).toContain('동기화');
    expect(importErrorMessage(error422('unknown_deck'))).not.toContain('열 매핑');
    expect(importErrorMessage(error422('unknown_notetype'))).toContain('동기화');
    expect(importErrorMessage(error422('archived_notetype'))).toContain('동기화');
    expect(importErrorMessage(error422('archived_notetype'))).toContain('보관');
    expect(importErrorMessage(error422('unknown_version'))).toContain('동기화');
    expect(importErrorMessage(error422('note_validation'))).not.toContain('열 매핑');
    expect(importErrorMessage(error422('note_validation'))).not.toContain('동기화');
    expect(importErrorMessage(error422('invalid_mapping'))).toBe(IMPORT_ERROR_MESSAGES.mapping);
    expect(importErrorMessage(error422('some_unknown_reason'))).not.toContain('열 매핑');
    expect(importErrorMessage(error422('some_unknown_reason'))).not.toContain('동기화');
    expect(importErrorMessage(error422('invalid_filename'))).toBe(
      IMPORT_ERROR_MESSAGES.invalidFilename
    );
    expect(importErrorMessage(error422('filename_too_long'))).toBe(
      IMPORT_ERROR_MESSAGES.invalidFilename
    );

    const rowsMessage = importErrorMessage(
      new ImportApiError({
        status: 413,
        code: 'payload_too_large',
        message: 'rows',
        details: { reason: 'rows' }
      })
    );
    expect(rowsMessage).toContain('행이 5만 개를 넘습니다');
    expect(rowsMessage).not.toContain('열이');
    const columnsMessage = importErrorMessage(
      new ImportApiError({
        status: 413,
        code: 'payload_too_large',
        message: 'columns',
        details: { reason: 'columns', max_columns: IMPORT_MAX_COLUMNS }
      })
    );
    expect(columnsMessage).toContain('열이 500개를 넘습니다');
    expect(columnsMessage).not.toContain('행이');
    const bytesMessage = importErrorMessage(
      new ImportApiError({
        status: 413,
        code: 'payload_too_large',
        message: 'bytes',
        details: { reason: 'bytes' }
      })
    );
    expect(bytesMessage).toContain('파일 크기가 10MB를 넘습니다');
    // Limit labels/messages derive from shared/limits.ts constants.
    expect(IMPORT_LIMIT_LABELS.bytes).toBe(`${IMPORT_MAX_BYTES / (1024 * 1024)}MB`);
    expect(IMPORT_LIMIT_LABELS.rows).toBe('5만');
    expect(IMPORT_LIMIT_LABELS.columns).toBe(String(IMPORT_MAX_COLUMNS));
    expect(IMPORT_ERROR_MESSAGES.tooLargeRows).toContain(
      `${new Intl.NumberFormat('ko-KR', { notation: 'compact' }).format(IMPORT_MAX_ROWS)}`
    );
    expect(IMPORT_ERROR_MESSAGES.tooLargeColumns).toContain(String(IMPORT_MAX_COLUMNS));

    const alreadyDone = new ImportApiError({
      status: 409,
      code: 'conflict',
      message: 'already done',
      details: { reason: 'already_done' }
    });
    expect(isAlreadyDoneError(alreadyDone)).toBe(true);
    expect(isVersionConflict(alreadyDone)).toBe(false);
    expect(importErrorMessage(alreadyDone)).toBe(IMPORT_ERROR_MESSAGES.alreadyDone);
    const conflict = new ImportApiError({
      status: 409,
      code: 'conflict',
      message: 'conflict',
      details: { current_version_id: 'basic@2' }
    });
    expect(isVersionConflict(conflict)).toBe(true);
  });

  it('maps sync engine states to guidance and notes navigation warnings', () => {
    expect(syncStateMessage('idle')).toBe('동기화했습니다.');
    expect(syncStateMessage('offline')).toContain('오프라인');
    expect(syncStateMessage('auth_required')).toContain('로그인');
    expect(syncStateMessage('device_revoked')).toContain('폐기');
    expect(syncStateMessage('upgrade_required')).toContain('업데이트');
    expect(syncStateMessage('device_changed')).toContain('기기 변경');
    expect(syncStateMessage('error')).toContain('동기화하지 못했습니다');
    expect(syncStateMessage('something_else')).toContain('동기화하지 못했습니다');
    expect(notesNavigationMessage('idle')).toBeNull();
    expect(notesNavigationMessage('offline')).toContain(
      '아직 동기화되지 않아 노트가 안 보일 수 있습니다'
    );
    expect(notesNavigationMessage('auth_required')).toContain('로그인');
  });

  it('rejects files over 10MB locally and parses common tags', () => {
    expect(validateLocalFile({ name: 'ok.csv', size: 10 * 1024 * 1024 })).toBe('');
    expect(validateLocalFile({ name: 'big.csv', size: 10 * 1024 * 1024 + 1 })).toBe(
      IMPORT_ERROR_MESSAGES.fileTooLarge
    );
    expect(parseCommonTags(' 영어, jlpt-n5  영어 ;; A::B ')).toEqual(['영어', 'jlpt-n5', 'a::b']);
  });

  it('filters local note types/decks to server-synced rows and marks pending ones unsynced', () => {
    const now = NOW;
    const base = {
      created_at: now,
      updated_at: now,
      deleted_at: null,
      device_id: 'device-a'
    };
    const types: NoteTypeRow[] = [
      {
        ...base,
        id: 'basic',
        name: '기본',
        current_version_id: 'basic@1',
        archived_at: null,
        server_seq: 1
      },
      {
        ...base,
        id: 'local-new',
        name: '로컬 새 유형',
        current_version_id: 'v-local',
        archived_at: null,
        server_seq: 0
      },
      {
        ...base,
        id: 'pending-rename',
        name: '이름 변경됨',
        current_version_id: 'v-server',
        archived_at: null,
        server_seq: 1
      },
      {
        ...base,
        id: 'archived',
        name: '보관',
        current_version_id: 'v-archived',
        archived_at: now,
        server_seq: 1
      }
    ];
    const versions: NoteTypeVersionRow[] = [
      {
        id: 'basic@0',
        type_id: 'basic',
        parent_id: null,
        definition: basicDefinition(),
        created_at: now,
        device_id: 'device-a',
        server_seq: 1
      },
      {
        id: 'basic@1',
        type_id: 'basic',
        parent_id: 'basic@0',
        definition: basicDefinition(),
        created_at: now,
        device_id: 'device-a',
        server_seq: 1
      },
      {
        id: 'v-local',
        type_id: 'local-new',
        parent_id: null,
        definition: customDefinition(),
        created_at: now,
        device_id: null,
        server_seq: 0
      },
      {
        id: 'v-server',
        type_id: 'pending-rename',
        parent_id: null,
        definition: customDefinition(),
        created_at: now,
        device_id: 'device-a',
        server_seq: 1
      },
      {
        id: 'v-archived',
        type_id: 'archived',
        parent_id: null,
        definition: customDefinition(),
        created_at: now,
        device_id: 'device-a',
        server_seq: 1
      }
    ];
    const decks: DeckRow[] = [
      {
        ...base,
        id: 'deck-synced',
        group_name: '영어',
        name: '단어',
        description: '',
        server_seq: 3
      },
      {
        ...base,
        id: 'deck-local',
        group_name: null,
        name: '로컬 덱',
        description: '',
        server_seq: 0
      }
    ];
    const outbox: OutboxRow[] = [
      {
        device_seq: 1,
        kind: 'upsert',
        entity: 'note_type',
        entity_id: 'pending-rename',
        payload: {},
        client_time: now
      },
      {
        device_seq: 2,
        kind: 'upsert',
        entity: 'deck',
        entity_id: 'deck-synced',
        payload: {},
        client_time: now
      }
    ];

    const options = buildLocalImportOptions({ types, versions, decks, outbox });
    expect(options.types.map((type) => type.id)).toEqual(['basic', 'local-new', 'pending-rename']);
    expect(options.types.find((type) => type.id === 'basic')?.synced).toBe(true);
    expect(options.types.find((type) => type.id === 'basic')?.versions).toEqual([
      expect.objectContaining({ id: 'basic@1', label: 'v2 (현재)', isCurrent: true, synced: true })
    ]);
    expect(options.types.find((type) => type.id === 'local-new')?.synced).toBe(false);
    expect(options.types.find((type) => type.id === 'pending-rename')?.synced).toBe(false);
    expect(options.decks).toEqual([
      { id: 'deck-local', label: '로컬 덱', group: null, synced: false },
      { id: 'deck-synced', label: '영어 / 단어', group: '영어', synced: false }
    ]);
  });

  it('requests one pull before navigating to notes and warns when not idle', async () => {
    const calls: string[] = [];
    const notices: string[] = [];
    const failed = await openNotesAfterPull({
      pull: async () => {
        calls.push('pull');
        throw new Error('network');
      },
      navigate: () => {
        calls.push('navigate');
      },
      notify: (message) => notices.push(message)
    });
    expect(calls).toEqual(['pull', 'navigate']);
    expect(failed.state).toBe('error');
    expect(notices[0]).toContain('아직 동기화되지 않아 노트가 안 보일 수 있습니다');

    const idleCalls: string[] = [];
    const idleNotices: string[] = [];
    const idle = await openNotesAfterPull({
      pull: async () => ({ state: 'idle' }),
      navigate: () => {
        idleCalls.push('navigate');
      },
      notify: (message) => idleNotices.push(message)
    });
    expect(idle).toEqual({ state: 'idle', message: null });
    expect(idleCalls).toEqual(['navigate']);
    expect(idleNotices).toEqual([]);

    const offlineNotices: string[] = [];
    const offline = await openNotesAfterPull({
      pull: async () => ({ state: 'offline' }),
      navigate: () => undefined,
      notify: (message) => offlineNotices.push(message)
    });
    expect(offline.message).toContain('오프라인');
    expect(offline.message).toContain('아직 동기화되지 않아 노트가 안 보일 수 있습니다');
    expect(offlineNotices).toHaveLength(1);
  });
});
