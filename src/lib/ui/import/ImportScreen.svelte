<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import Icon from '../components/Icon.svelte';
  import TextField from '../components/TextField.svelte';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';
  import type { DimsDB } from '#lib/client/index.js';
  import { parseImportDocument, sampleRows as sampleImportRows } from '#lib/core/import/index.js';
  import type { NoteTypeDefinition } from '#lib/shared/types.js';
  import {
    createHttpImportApi,
    ImportApiError,
    type ColumnMap,
    type Delimiter,
    type DelimiterChoice,
    type DuplicateMode,
    type ImportApi,
    type ImportColumn,
    type ImportOptions,
    type PreviewResult,
    type PreviewRow,
    type PreviewRowError,
    type RunResult,
    type UploadResult
  } from './contract.js';
  import {
    autoMapColumns,
    buildImportOptions,
    buildLocalImportOptions,
    conflictCurrentVersionId,
    DELIMITER_OPTIONS,
    DUPLICATE_OPTIONS,
    fieldNameMap,
    fieldRequiredSet,
    IMPORT_ERROR_MESSAGES,
    IMPORT_LIMIT_LABELS,
    importErrorMessage,
    isMappingValidationError,
    isVersionConflict,
    mappingEquals,
    normalizeSuggestedMapping,
    openNotesAfterPull,
    parseCommonTags,
    syncStateMessage,
    transitionImportStep,
    validateLocalFile,
    validateMapping,
    type ImportStep,
    type LocalImportDeckOption,
    type LocalImportTypeOption
  } from './model.js';

  type SyncRequester = () => Promise<{ state: string }>;

  let {
    api = createHttpImportApi(),
    openNotes,
    requestSync,
    navigateToNotes,
    notify
  }: {
    api?: ImportApi;
    openNotes?: () => Promise<void>;
    requestSync?: SyncRequester;
    navigateToNotes?: () => Promise<void>;
    notify?: (message: string) => void;
  } = $props();

  const STEPS: readonly { id: ImportStep; label: string }[] = [
    { id: 'file', label: '파일 선택' },
    { id: 'settings', label: '설정' },
    { id: 'preview', label: '미리보기' },
    { id: 'result', label: '결과' }
  ];

  let step = $state<ImportStep>('file');
  let runtimeDb = $state<DimsDB | undefined>();

  let file = $state<File | null>(null);
  let job = $state<UploadResult | null>(null);
  let columns = $state<ImportColumn[]>([]);
  let sampleRows = $state<string[][]>([]);
  let rowCount = $state(0);
  let delimiterChoice = $state<DelimiterChoice>('auto');
  let hasHeader = $state(true);
  let mapping = $state<ColumnMap[]>([]);
  let autoMapping = $state<ColumnMap[]>([]);

  let types = $state<LocalImportTypeOption[]>([]);
  let decks = $state<LocalImportDeckOption[]>([]);
  let selectedTypeId = $state('');
  let selectedVersionId = $state('');
  let definition = $state<NoteTypeDefinition | null>(null);
  let selectedDeckId = $state('');
  let commonTagsInput = $state('');
  let duplicate = $state<DuplicateMode>('skip');

  let preview = $state<PreviewResult | null>(null);
  let result = $state<RunResult | null>(null);

  let localLoading = $state(true);
  let localError = $state('');
  let showLocalSkeleton = $state(false);
  let uploadError = $state('');
  let retryFile = $state<File | null>(null);
  let uploading = $state(false);
  let dragging = $state(false);
  let refreshing = $state(false);
  let settingsError = $state('');
  let settingsNotice = $state('');
  let previewing = $state(false);
  let previewError = $state('');
  let running = $state(false);
  let runError = $state('');
  let conflictMessage = $state('');
  let syncMessage = $state('');
  let syncing = $state(false);
  let navigating = $state(false);
  let fileInput: HTMLInputElement | undefined = $state();

  let localLoadPromise: Promise<void> | null = null;

  const stepIndex = $derived(STEPS.findIndex((item) => item.id === step));
  const selectedType = $derived(types.find((item) => item.id === selectedTypeId));
  const selectedVersion = $derived(
    selectedType?.versions.find((item) => item.id === selectedVersionId)
  );
  const selectedDeck = $derived(decks.find((item) => item.id === selectedDeckId));
  const currentVersionLabel = $derived(
    selectedVersion ? selectedVersion.label.replace(/\s*\(현재\)\s*$/, '') : ''
  );
  const previewFields = $derived(definition?.fields ?? []);
  const duplicateHint = $derived(
    DUPLICATE_OPTIONS.find((option) => option.id === duplicate)?.hint ?? ''
  );
  const typeSynced = $derived(Boolean(selectedType?.synced && selectedVersion?.synced));
  const commonTags = $derived(parseCommonTags(commonTagsInput));
  const mappingIssues = $derived(
    validateMapping({ columns, mapping, definition, typeId: selectedTypeId })
  );
  const requiredIds = $derived(fieldRequiredSet(selectedTypeId, definition));
  const fieldNames = $derived(fieldNameMap(definition));
  const hasSyncedType = $derived(types.some((item) => item.synced));
  const hasSyncedDeck = $derived(decks.some((item) => item.synced));
  const unsyncedTypeNames = $derived(
    types
      .filter((item) => !item.synced)
      .map((item) => item.name)
      .join(', ')
  );
  const canRequestPreview = $derived(
    !localLoading &&
      Boolean(
        job &&
        definition &&
        columns.length > 0 &&
        typeSynced &&
        selectedDeck?.synced &&
        mappingIssues.length === 0 &&
        !previewing &&
        !refreshing
      )
  );
  const canRun = $derived(
    Boolean(
      job &&
      preview &&
      definition &&
      typeSynced &&
      selectedDeck?.synced &&
      mappingIssues.length === 0 &&
      !running &&
      !previewing
    )
  );
  const errorRows = $derived(preview?.rows.filter((row) => row.action === 'error') ?? []);
  const totalResultRows = $derived(
    result ? result.summary.notes_added + result.summary.skipped + result.summary.errors : 0
  );

  onMount(() => {
    runtimeDb = getRuntime().db;
    const timer = window.setTimeout(() => (showLocalSkeleton = true), 300);
    void startLocalLoad();
    return () => window.clearTimeout(timer);
  });

  function startLocalLoad(): Promise<void> {
    localLoadPromise = loadLocalOptions();
    return localLoadPromise;
  }

  async function ensureLocalOptions(): Promise<void> {
    if (localLoadPromise) await localLoadPromise;
    else await startLocalLoad();
    if (localError) await startLocalLoad();
  }

  async function loadLocalOptions(): Promise<void> {
    localLoading = true;
    localError = '';
    try {
      const db = runtimeDb ?? getRuntime().db;
      runtimeDb = db;
      const [typeRows, versionRows, deckRows, outboxRows] = await Promise.all([
        db.note_type.toArray(),
        db.note_type_version.toArray(),
        db.deck.toArray(),
        db.outbox.toArray()
      ]);
      const options = buildLocalImportOptions({
        types: typeRows,
        versions: versionRows,
        decks: deckRows,
        outbox: outboxRows
      });
      types = options.types;
      decks = options.decks;
      syncSelections();
    } catch (cause) {
      localError = cause instanceof Error ? cause.message : '로컬 데이터를 불러오지 못했습니다.';
    } finally {
      localLoading = false;
    }
  }

  function syncSelections(): void {
    let type = types.find((item) => item.id === selectedTypeId);
    if (!type) {
      type =
        types.find((item) => item.id === 'basic' && item.synced) ??
        types.find((item) => item.synced) ??
        types.find((item) => item.id === 'basic') ??
        types[0];
    }
    selectedTypeId = type?.id ?? '';

    const version =
      type?.versions.find((item) => item.id === type.currentVersionId) ?? type?.versions[0];
    selectedVersionId = version?.id ?? '';
    definition = version?.definition ?? null;

    let deck = decks.find((item) => item.id === selectedDeckId);
    if (!deck) deck = decks.find((item) => item.synced) ?? decks[0];
    selectedDeckId = deck?.id ?? '';
  }

  function cloneMaps(source: readonly ColumnMap[]): ColumnMap[] {
    return source.map((item) =>
      item.kind === 'field'
        ? { kind: 'field' as const, field_id: item.field_id }
        : item.kind === 'tags'
          ? { kind: 'tags' as const }
          : { kind: 'ignore' as const }
    );
  }

  function resetMapping(useServerSuggestion = false): void {
    if (!definition) {
      autoMapping = columns.map(() => ({ kind: 'ignore' as const }));
      mapping = cloneMaps(autoMapping);
      return;
    }
    const suggested =
      useServerSuggestion && job
        ? normalizeSuggestedMapping(job.suggested_mapping, columns, definition)
        : null;
    const auto = suggested ?? autoMapColumns({ columns, definition, typeId: selectedTypeId });
    autoMapping = cloneMaps(auto);
    mapping = cloneMaps(auto);
  }

  function mappingForUpload(
    response: UploadResult,
    typeId: string,
    versionId: string,
    def: NoteTypeDefinition | null
  ): ColumnMap[] {
    if (def && response.notetype_id === typeId && response.version_id === versionId) {
      const suggested = normalizeSuggestedMapping(
        response.suggested_mapping,
        response.columns,
        def
      );
      if (suggested) return suggested;
    }
    return autoMapColumns({
      columns: response.columns,
      definition: def,
      typeId
    });
  }

  function applyUploadResponse(response: UploadResult): void {
    job = response;
    columns = response.columns;
    sampleRows = response.sample_rows;
    rowCount = response.row_count;
    hasHeader = response.has_header;
    delimiterChoice = response.delimiter;
    preview = null;
    previewError = '';
    runError = '';
    conflictMessage = '';
    settingsError = '';
    settingsNotice = '';

    if (!selectedType || !selectedType.synced || !selectedVersion || !selectedVersion.synced) {
      const preferredType =
        types.find((item) => item.id === response.notetype_id && item.synced) ??
        types.find((item) => item.id === 'basic' && item.synced) ??
        types.find((item) => item.synced);
      if (preferredType) {
        selectedTypeId = preferredType.id;
        const preferredVersion =
          preferredType.versions.find(
            (item) => item.id === preferredType.currentVersionId && item.synced
          ) ?? preferredType.versions[0];
        selectedVersionId = preferredVersion?.id ?? '';
        definition = preferredVersion?.definition ?? null;
      }
    }

    const auto = mappingForUpload(response, selectedTypeId, selectedVersionId, definition);
    autoMapping = cloneMaps(auto);
    mapping = cloneMaps(auto);
  }

  function clearPreviewState(): void {
    preview = null;
    previewError = '';
    runError = '';
    conflictMessage = '';
    settingsError = '';
    settingsNotice = '';
    syncMessage = '';
  }

  function clearTransientErrors(): void {
    uploadError = '';
    retryFile = null;
    settingsError = '';
    settingsNotice = '';
    syncMessage = '';
    previewError = '';
    runError = '';
    conflictMessage = '';
  }

  function isRetryableUpload(error: unknown): boolean {
    return (
      error instanceof ImportApiError &&
      (error.offline || error.status === 0 || error.status >= 500)
    );
  }

  async function uploadFile(candidate: File): Promise<void> {
    if (uploading || refreshing) return;
    uploadError = '';
    retryFile = null;
    const localMessage = validateLocalFile(candidate);
    if (localMessage) {
      uploadError = localMessage;
      return;
    }
    uploading = true;
    try {
      await ensureLocalOptions();
      const response = await api.upload({
        file: candidate,
        filename: candidate.name,
        delimiter: 'auto',
        hasHeader: true
      });
      file = candidate;
      clearTransientErrors();
      applyUploadResponse(response);
      step = transitionImportStep(step, 'upload_success');
    } catch (cause) {
      uploadError = importErrorMessage(cause, '파일을 올리지 못했습니다.');
      retryFile = isRetryableUpload(cause) ? candidate : null;
    } finally {
      uploading = false;
    }
  }

  function onFileInput(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    const picked = input.files?.[0];
    input.value = '';
    if (picked) void uploadFile(picked);
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    dragging = false;
    if (uploading || refreshing) return;
    const dropped = event.dataTransfer?.files?.[0];
    if (dropped) void uploadFile(dropped);
  }

  function decodeDelimiter(value: string): DelimiterChoice {
    return DELIMITER_OPTIONS.some((option) => option.id === value)
      ? (value as DelimiterChoice)
      : 'auto';
  }

  type PreviewShape = {
    columns: ImportColumn[];
    sampleRows: string[][];
    rowCount: number;
    delimiter: Delimiter;
    hasHeader: boolean;
  };

  async function parseLocalShape(
    delimiter: DelimiterChoice,
    header: boolean
  ): Promise<PreviewShape | null> {
    if (!file) return null;
    try {
      const text = await file.text();
      const document = parseImportDocument(text, { delimiter, has_header: header });
      return {
        columns: document.columns,
        sampleRows: sampleImportRows(document.rows, 20),
        rowCount: document.rows.length,
        delimiter: document.delimiter,
        hasHeader: document.has_header
      };
    } catch {
      return null;
    }
  }

  function applyRefreshedShape(shape: PreviewShape): void {
    columns = shape.columns;
    sampleRows = shape.sampleRows;
    rowCount = shape.rowCount;
    delimiterChoice = shape.delimiter;
    hasHeader = shape.hasHeader;
    resetMapping();
    settingsNotice = '열 매핑을 확인한 뒤 미리보기를 눌러 주세요.';
  }

  async function applyPreviewShape(response: PreviewResult): Promise<void> {
    let nextColumns = Array.isArray(response.columns) ? response.columns : columns;
    let nextSampleRows = Array.isArray(response.sample_rows) ? response.sample_rows : sampleRows;
    if (!Array.isArray(response.columns) || !Array.isArray(response.sample_rows)) {
      const local = await parseLocalShape(response.delimiter, response.has_header);
      if (local) {
        nextColumns = local.columns;
        nextSampleRows = local.sampleRows;
      }
    }
    applyRefreshedShape({
      columns: nextColumns,
      sampleRows: nextSampleRows,
      rowCount: response.row_count,
      delimiter: response.delimiter,
      hasHeader: response.has_header
    });
  }

  function onDelimiterChange(event: Event): void {
    delimiterChoice = decodeDelimiter((event.currentTarget as HTMLSelectElement).value);
    void refreshFromPreview();
  }

  function onHeaderChange(event: Event): void {
    hasHeader = (event.currentTarget as HTMLInputElement).checked;
    void refreshFromPreview();
  }

  async function refreshFromPreview(): Promise<void> {
    if (!job || refreshing || uploading) return;
    const targetJob = job;
    refreshing = true;
    settingsError = '';
    settingsNotice = '';
    preview = null;
    previewError = '';
    runError = '';
    conflictMessage = '';
    try {
      const response = await api.preview(targetJob.id, buildOptions());
      await applyPreviewShape(response);
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await handleVersionConflict(cause);
        return;
      }
      if (isMappingValidationError(cause) && file) {
        const local = await parseLocalShape(delimiterChoice, hasHeader);
        if (local) {
          applyRefreshedShape(local);
          if (!definition || !typeSynced || !selectedDeck?.synced) return;
          const issues = validateMapping({
            columns,
            mapping,
            definition,
            typeId: selectedTypeId
          });
          if (issues.length > 0) return;
          try {
            const retried = await api.preview(targetJob.id, buildOptions());
            await applyPreviewShape(retried);
          } catch (retryCause) {
            if (isVersionConflict(retryCause)) {
              await handleVersionConflict(retryCause);
              return;
            }
            settingsError = importErrorMessage(
              retryCause,
              '구분자와 헤더 설정을 다시 적용하지 못했습니다.'
            );
          }
          return;
        }
      }
      settingsError = importErrorMessage(cause, '구분자와 헤더 설정을 다시 적용하지 못했습니다.');
    } finally {
      refreshing = false;
    }
  }

  function selectVersionForType(type: LocalImportTypeOption | undefined): void {
    selectedVersionId = '';
    definition = null;
    if (!type) return;
    const version =
      type.versions.find((item) => item.id === type.currentVersionId) ?? type.versions[0];
    selectedVersionId = version?.id ?? '';
    definition = version?.definition ?? null;
  }

  function onTypeChange(event: Event): void {
    selectedTypeId = (event.currentTarget as HTMLSelectElement).value;
    selectVersionForType(types.find((item) => item.id === selectedTypeId));
    resetMapping();
    clearPreviewState();
  }

  function onDeckChange(event: Event): void {
    selectedDeckId = (event.currentTarget as HTMLSelectElement).value;
    clearPreviewState();
  }

  function onDuplicateChange(mode: DuplicateMode): void {
    duplicate = mode;
    clearPreviewState();
  }

  function mappingAt(index: number): ColumnMap {
    return mapping[index] ?? { kind: 'ignore' };
  }

  function parseMappingValue(value: string): ColumnMap {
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

  function onMappingChange(index: number, value: string): void {
    const next = cloneMaps(mapping);
    next[index] = parseMappingValue(value);
    mapping = next;
    clearPreviewState();
  }

  function buildOptions(): ImportOptions {
    return buildImportOptions({
      delimiter: delimiterChoice,
      hasHeader,
      typeId: selectedTypeId,
      versionId: selectedVersionId,
      deckId: selectedDeckId,
      tags: commonTags,
      mapping,
      duplicate
    });
  }

  async function requestPreview(): Promise<void> {
    if (previewing || refreshing || uploading) return;
    if (!job || !definition || !canRequestPreview) return;
    previewing = true;
    previewError = '';
    conflictMessage = '';
    settingsError = '';
    settingsNotice = '';
    try {
      const response = await api.preview(job.id, buildOptions());
      preview = response;
      step = transitionImportStep(step, 'preview_success');
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await handleVersionConflict(cause);
        return;
      }
      previewError = importErrorMessage(cause, '미리보기를 만들지 못했습니다.');
    } finally {
      previewing = false;
    }
  }

  async function handleVersionConflict(cause: unknown): Promise<void> {
    preview = null;
    previewError = '';
    runError = '';
    settingsNotice = '';
    result = null;
    step = transitionImportStep(step, 'conflict');
    conflictMessage = IMPORT_ERROR_MESSAGES.versionConflict;
    await loadLocalOptions();
    const currentId = conflictCurrentVersionId(cause);
    if (!currentId) return;
    const version = selectedType?.versions.find((item) => item.id === currentId);
    if (version) {
      selectedVersionId = currentId;
      definition = version.definition;
      resetMapping();
      conflictMessage = IMPORT_ERROR_MESSAGES.versionConflict;
    } else {
      conflictMessage = IMPORT_ERROR_MESSAGES.versionConflictSync;
    }
  }

  async function runImport(): Promise<void> {
    if (running || previewing) return;
    if (!job || !preview || !canRun) return;
    running = true;
    runError = '';
    conflictMessage = '';
    try {
      const response = await api.run(job.id, buildOptions());
      result = response;
      step = transitionImportStep(step, 'run_success');
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await handleVersionConflict(cause);
        return;
      }
      runError = importErrorMessage(cause, '임포트를 실행하지 못했습니다.');
    } finally {
      running = false;
    }
  }

  function backToFile(): void {
    step = transitionImportStep(step, 'back_to_file');
    clearTransientErrors();
  }

  function backToSettings(): void {
    step = transitionImportStep(step, 'back_to_settings');
    preview = null;
    previewError = '';
    runError = '';
    settingsError = '';
    settingsNotice = '';
    conflictMessage = '';
  }

  function showMessage(message: string): void {
    if (notify) notify(message);
    else app.toast(message);
  }

  function runSync(): Promise<{ state: string }> {
    return requestSync ? requestSync() : getRuntime().engine.request('manual', { counts: true });
  }

  async function synchronize(): Promise<void> {
    if (syncing) return;
    syncing = true;
    syncMessage = '';
    try {
      const result = await runSync();
      if (result.state === 'idle') {
        await loadLocalOptions();
        resetMapping();
        showMessage(syncStateMessage('idle'));
        return;
      }
      syncMessage = syncStateMessage(result.state);
      showMessage(syncMessage);
    } catch {
      syncMessage = syncStateMessage('error');
      showMessage(syncMessage);
    } finally {
      syncing = false;
    }
  }

  async function openNotesList(): Promise<void> {
    if (navigating) return;
    navigating = true;
    try {
      if (openNotes) {
        await openNotes();
        return;
      }
      await openNotesAfterPull({
        pull: runSync,
        navigate: () => (navigateToNotes ? navigateToNotes() : goto(resolve('/(local)/notes'))),
        notify: (message) => {
          syncMessage = message;
          showMessage(message);
        }
      });
    } finally {
      navigating = false;
    }
  }

  function previewFieldLabel(fieldId: string | null): string {
    if (!fieldId) return '행';
    return fieldNames.get(fieldId) ?? fieldId;
  }

  function previewErrorShort(error: PreviewRowError): string {
    const field = previewFieldLabel(error.field_id);
    if (error.reason === 'required') return `${field} 누락`;
    if (error.reason === 'no_cards') return '생성 카드 없음';
    return `${field} 오류`;
  }

  function previewErrorSentence(error: PreviewRowError): string {
    const field = previewFieldLabel(error.field_id);
    if (error.reason === 'required') return `${field}에 값이 없습니다.`;
    if (error.reason === 'no_cards') return '생성되는 카드가 없습니다.';
    return `${field} 값을 확인해 주세요.`;
  }

  function previewStatusLabel(row: PreviewRow): string {
    if (row.action === 'add') return '추가';
    if (row.action === 'skip') return '중복 · 건너뜀';
    const reasons = row.errors.map(previewErrorShort).join(', ');
    return reasons ? `오류 · ${reasons}` : '오류';
  }

  function previewWarningText(warning: string): string {
    const [kind, count] = warning.split(':');
    if (kind === 'missing_columns') return `열 ${count}개 부족`;
    if (kind === 'extra_columns') return `열 ${count}개 무시`;
    return '형식 경고';
  }

  function isErrorField(row: PreviewRow, fieldId: string): boolean {
    return row.action === 'error' && row.errors.some((error) => error.field_id === fieldId);
  }

  function startOver(): void {
    step = transitionImportStep(step, 'reset');
    file = null;
    job = null;
    columns = [];
    sampleRows = [];
    rowCount = 0;
    delimiterChoice = 'auto';
    hasHeader = true;
    mapping = [];
    autoMapping = [];
    preview = null;
    result = null;
    uploadError = '';
    retryFile = null;
    uploading = false;
    refreshing = false;
    settingsError = '';
    settingsNotice = '';
    previewing = false;
    previewError = '';
    running = false;
    runError = '';
    conflictMessage = '';
    syncMessage = '';
    syncing = false;
    navigating = false;
  }
</script>

<svelte:head>
  <title>임포트 · Dims</title>
</svelte:head>

<div class="import-screen">
  <header class="head">
    <div class="title-row">
      <h1>임포트</h1>
      <span class="online-chip">온라인 전용</span>
    </div>
    {#if job && step !== 'file'}
      <div class="head-file">
        <span class="file-chip">
          <span class="file-chip-name">{job.filename}</span>
          <span class="file-chip-meta">· {rowCount}행 · UTF-8</span>
        </span>
        {#if step === 'settings'}
          <Button variant="secondary" onclick={backToFile}>다른 파일 선택</Button>
        {/if}
      </div>
    {/if}
  </header>

  <ol class="steps" aria-label="임포트 단계">
    {#each STEPS as item, index (item.id)}
      {@const done = index < stepIndex}
      <li
        class:active={step === item.id}
        class:done
        aria-current={step === item.id ? 'step' : undefined}
      >
        <span class="step-marker" class:active={step === item.id} class:done>
          {#if done}
            <Icon name="check" size={14} />
          {:else}
            {index + 1}
          {/if}
        </span>
        <span class="step-label">{item.label}</span>
      </li>
    {/each}
  </ol>

  {#if step === 'file'}
    <section class="file-step" aria-labelledby="import-file-title">
      <h2 id="import-file-title">파일 선택</h2>
      <div
        class="dropzone"
        class:dragging
        role="group"
        aria-label="CSV/TSV 파일 선택 또는 끌어 놓기"
        ondragover={(event) => {
          event.preventDefault();
          dragging = true;
        }}
        ondragleave={() => (dragging = false)}
        ondrop={onDrop}
      >
        <span class="upload-badge" aria-hidden="true">
          <svg
            class="upload-icon desktop-only"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 16V4m0 0L8 8m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
          </svg>
          <span class="mobile-only">CSV</span>
        </span>
        <p class="drop-title">
          <span class="desktop-only">CSV 또는 TSV 파일을 여기로 끌어오세요</span>
          <span class="mobile-only">CSV / TSV 파일 선택</span>
        </p>
        <p class="drop-limits">
          <span class="desktop-only">
            UTF-8 인코딩 · 최대 {IMPORT_LIMIT_LABELS.bytes} · 최대 {IMPORT_LIMIT_LABELS.rows}행
          </span>
          <span class="mobile-only">
            UTF-8 · 최대 {IMPORT_LIMIT_LABELS.bytes} · {IMPORT_LIMIT_LABELS.rows} 행까지 지원
          </span>
        </p>
        <input
          bind:this={fileInput}
          class="visually-hidden"
          type="file"
          accept=".csv,.tsv,text/csv,text/tab-separated-values"
          tabindex="-1"
          aria-hidden="true"
          disabled={uploading}
          onchange={onFileInput}
        />
        <Button
          variant="primary"
          loading={uploading}
          disabled={uploading}
          onclick={() => fileInput?.click()}
        >
          <span class="desktop-only">파일 선택</span>
          <span class="mobile-only">파일 선택하기</span>
        </Button>
      </div>

      {#if uploading}
        <p class="loading" role="status">파일을 올리고 분석하는 중…</p>
      {/if}

      {#if uploadError}
        <AlertBanner tone="alert" title="파일을 가져오지 못했습니다">
          {uploadError}
          {#snippet action()}
            {#if retryFile}
              <Button variant="secondary" onclick={() => void uploadFile(retryFile!)}>
                다시 시도
              </Button>
            {/if}
          {/snippet}
        </AlertBanner>
      {/if}

      <section class="format-example" aria-labelledby="import-format-title">
        <h2 id="import-format-title">파일 형식 예시</h2>
        <p class="muted small">첫 행에 필드 이름을 입력하면 해당 열을 자동으로 연결합니다.</p>
        <div class="table-scroll">
          <table class="example-table">
            <thead>
              <tr>
                <th scope="col">앞면</th>
                <th scope="col">뒷면</th>
                <th scope="col">메모</th>
                <th scope="col">태그</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>引き出す</td>
                <td>꺼내다</td>
                <td>예금을 인출하다</td>
                <td>동사</td>
              </tr>
              <tr>
                <td>確かめる</td>
                <td>확인하다</td>
                <td>사실을 확인하다</td>
                <td>동사</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="guide-card" aria-labelledby="import-guide-title">
        <h2 id="import-guide-title">안내</h2>
        <p>
          CSV/TSV · UTF-8(BOM 허용) · 최대 {IMPORT_LIMIT_LABELS.bytes} · {IMPORT_LIMIT_LABELS.rows}
          행 · {IMPORT_LIMIT_LABELS.columns}개 열까지 가져올 수 있습니다. 인코딩이 UTF-8이 아니면
          오류로 안내합니다.
        </p>
        <p>
          {IMPORT_LIMIT_LABELS.bytes}를 넘는 파일은 선택 즉시 안내하며, {IMPORT_LIMIT_LABELS.rows}
          행·{IMPORT_LIMIT_LABELS.columns}개 열 초과는 서버가 거절합니다.
        </p>
        <p>
          대용량 파일이나 열 매핑 작업은 데스크톱에서 더 편리하게 진행할 수 있습니다. 임포트는
          인터넷에 연결되어 있을 때만 사용할 수 있습니다.
        </p>
      </section>
    </section>
  {:else if step === 'settings'}
    <div class="stack">
      {#if conflictMessage}
        <AlertBanner tone="warning" title="버전이 변경되었습니다">
          {conflictMessage}
        </AlertBanner>
      {/if}
      {#if settingsError}
        <AlertBanner tone="alert" title="설정을 다시 적용하지 못했습니다">
          {settingsError}
          {#snippet action()}
            <Button variant="secondary" onclick={() => void refreshFromPreview()}>다시 시도</Button>
          {/snippet}
        </AlertBanner>
      {/if}
      {#if previewError}
        <AlertBanner tone="alert" title="미리보기를 만들지 못했습니다">
          {previewError}
        </AlertBanner>
      {/if}
      {#if settingsNotice}
        <AlertBanner tone="neutral" title="열과 샘플을 다시 불러왔습니다">
          {settingsNotice}
        </AlertBanner>
      {/if}
      {#if syncMessage}
        <AlertBanner tone="warning" title="동기화하지 못했습니다">
          {syncMessage}
        </AlertBanner>
      {/if}

      {#if localLoading}
        {#if showLocalSkeleton}
          <div class="skeleton options-skeleton" aria-hidden="true"></div>
        {:else}
          <p class="muted" role="status">로컬 데이터를 불러오는 중…</p>
        {/if}
      {:else}
        {#if localError}
          <AlertBanner tone="alert" title="로컬 데이터를 불러오지 못했습니다">
            {localError}
            {#snippet action()}
              <Button variant="secondary" onclick={() => void startLocalLoad()}>다시 시도</Button>
            {/snippet}
          </AlertBanner>
        {/if}

        {#if !hasSyncedType && !localLoading}
          <AlertBanner tone="warning" title="동기화된 노트 유형이 없습니다">
            임포트하려면 먼저 서버에 동기화된 노트 유형이 필요합니다. 로컬에서 만든 유형은 동기화한
            뒤 선택할 수 있습니다.
            {#snippet action()}
              <Button variant="secondary" loading={syncing} onclick={() => void synchronize()}>
                지금 동기화
              </Button>
            {/snippet}
          </AlertBanner>
        {:else if selectedType && !typeSynced}
          <AlertBanner tone="warning" title="동기화되지 않은 노트 유형">
            선택한 노트 유형이나 버전이 아직 서버에 동기화되지 않았습니다. 먼저 동기화한 뒤
            임포트하세요.
            {#snippet action()}
              <Button variant="secondary" loading={syncing} onclick={() => void synchronize()}>
                지금 동기화
              </Button>
            {/snippet}
          </AlertBanner>
        {/if}

        {#if job}
          <section class="settings-section" aria-labelledby="import-settings-title">
            <div class="section-head">
              <h2 id="import-settings-title">가져오기 설정</h2>
              {#if unsyncedTypeNames}
                <p class="muted small">동기화 필요 유형: {unsyncedTypeNames}</p>
              {/if}
            </div>

            <div class="settings-row">
              <label class="field">
                <span>덱</span>
                <select
                  bind:value={selectedDeckId}
                  disabled={refreshing || uploading || decks.length === 0}
                  onchange={onDeckChange}
                >
                  {#if !selectedDeckId}
                    <option value="">덱을 선택하세요</option>
                  {/if}
                  {#each decks as deck (deck.id)}
                    <option value={deck.id} disabled={!deck.synced}>
                      {deck.label}{deck.synced ? '' : ' (동기화 필요)'}
                    </option>
                  {/each}
                </select>
              </label>
              <div class="field">
                <div class="field-head">
                  <label for="import-type-select">노트 유형</label>
                  {#if currentVersionLabel}
                    <span class="version-note">현재 버전 {currentVersionLabel}</span>
                  {/if}
                </div>
                <select
                  id="import-type-select"
                  bind:value={selectedTypeId}
                  disabled={refreshing || uploading || types.length === 0}
                  onchange={onTypeChange}
                >
                  {#if types.length === 0}
                    <option value="">노트 유형이 없습니다</option>
                  {/if}
                  {#each types as type (type.id)}
                    <option value={type.id} disabled={!type.synced}>
                      {type.name}{type.synced ? '' : ' (동기화 필요)'}
                    </option>
                  {/each}
                </select>
              </div>
              <label class="field">
                <span>구분자</span>
                <select
                  bind:value={delimiterChoice}
                  disabled={refreshing || uploading}
                  onchange={onDelimiterChange}
                >
                  {#each DELIMITER_OPTIONS as option (option.id)}
                    <option value={option.id}>{option.label}</option>
                  {/each}
                </select>
              </label>
              <label class="field">
                <span>중복 처리</span>
                <select
                  value={duplicate}
                  disabled={refreshing || uploading}
                  onchange={(event) =>
                    onDuplicateChange(
                      (event.currentTarget as HTMLSelectElement).value as DuplicateMode
                    )}
                >
                  {#each DUPLICATE_OPTIONS as option (option.id)}
                    <option value={option.id}>{option.label}</option>
                  {/each}
                </select>
              </label>
            </div>
            {#if duplicateHint}
              <p class="muted small duplicate-hint">{duplicateHint}</p>
            {/if}

            <div class="tags-header-row">
              <div class="tags-field">
                <TextField
                  label="공통 태그"
                  bind:value={commonTagsInput}
                  placeholder="예: 영어, jlpt-n5"
                  hint="모든 행에 붙일 태그 · 쉼표 또는 공백으로 구분"
                  onenter={() => clearPreviewState()}
                />
              </div>
              <label class="check header-check">
                <input
                  type="checkbox"
                  checked={hasHeader}
                  disabled={refreshing || uploading}
                  onchange={onHeaderChange}
                />
                <span>첫 행을 헤더로 사용</span>
              </label>
            </div>

            {#if !hasSyncedDeck && !localLoading}
              <AlertBanner tone="warning" title="동기화된 덱이 없습니다">
                덱을 만들고 동기화한 뒤 임포트할 수 있습니다.
              </AlertBanner>
            {/if}
          </section>
        {/if}

        <section class="mapping-section" aria-labelledby="import-mapping-title">
          <div class="section-head">
            <h2 id="import-mapping-title">열 매핑</h2>
            {#if columns.length > 0 && mappingIssues.length === 0}
              <span class="muted small">
                헤더 이름을 기준으로 {columns.length}개 열을 연결했습니다.
              </span>
            {/if}
          </div>
          <p class="muted small">
            헤더 이름이 필드 이름과 일치하면 자동 매핑됩니다. 같은 필드를 두 번 연결하거나 필수
            필드를 빠뜨리면 진행할 수 없습니다.
          </p>

          {#if columns.length === 0}
            <AlertBanner tone="alert" title="열이 없습니다">
              파일에서 열을 찾지 못했습니다. 구분자와 파일 내용을 확인해 주세요.
            </AlertBanner>
          {:else}
            {#if mappingIssues.length > 0}
              <AlertBanner tone="alert" title="매핑을 확인하세요">
                <ul class="error-list">
                  {#each mappingIssues as issue (issue.code + (issue.fieldId ?? ''))}
                    <li>{issue.message}</li>
                  {/each}
                </ul>
              </AlertBanner>
            {/if}

            <div class="table-scroll mapping-scroll">
              <table class="mapping-table">
                <thead>
                  <tr>
                    <th scope="col">파일 열</th>
                    <th scope="col">첫 행 예시</th>
                    <th scope="col">노트 필드</th>
                  </tr>
                </thead>
                <tbody>
                  {#each columns as column, index (column.index ?? index)}
                    {@const current = mappingAt(index)}
                    <tr class="mapping-row">
                      <td data-label="파일 열" class="mapping-column">
                        <strong>{column.header ?? '(헤더 없음)'}</strong>
                        <span class="muted small mapping-col">열 {index + 1}</span>
                      </td>
                      <td data-label="첫 행 예시" class="mapping-sample">
                        {sampleRows[0]?.[column.index] ?? '—'}
                      </td>
                      <td data-label="노트 필드" class="mapping-target">
                        <span class="mapping-arrow" aria-hidden="true">→</span>
                        <div class="mapping-select-wrap">
                          <select
                            aria-label={`열 ${index + 1} 매핑`}
                            disabled={refreshing || !definition}
                            onchange={(event) =>
                              onMappingChange(
                                index,
                                (event.currentTarget as HTMLSelectElement).value
                              )}
                          >
                            <option value="ignore" selected={current.kind === 'ignore'}>
                              무시
                            </option>
                            <option value="tags" selected={current.kind === 'tags'}>태그</option>
                            {#each definition?.fields ?? [] as field (field.id)}
                              <option
                                value={`field:${field.id}`}
                                selected={current.kind === 'field' && current.field_id === field.id}
                              >
                                {field.name}{requiredIds.has(field.id) ? ' (필수)' : ''}
                              </option>
                            {/each}
                          </select>
                          {#if current.kind !== 'ignore' && mappingEquals(current, autoMapping[index])}
                            <span class="auto-badge">자동 매핑</span>
                          {/if}
                        </div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>

        {#if refreshing}
          <p class="muted small" role="status">구분자와 헤더 설정을 다시 적용하는 중…</p>
        {/if}

        <div class="step-footer">
          <Button variant="secondary" onclick={backToFile}>이전</Button>
          <Button
            variant="primary"
            loading={previewing}
            disabled={!canRequestPreview}
            onclick={() => void requestPreview()}
          >
            미리보기
          </Button>
        </div>
      {/if}
    </div>
  {:else if step === 'preview'}
    {#if preview}
      <div class="stack">
        <section class="totals summary-band" aria-label="예상 결과">
          <div class="total">
            <span class="total-label muted small">전체 행</span>
            <strong>{preview.row_count}<span class="unit">행</span></strong>
          </div>
          <div class="total">
            <span class="total-label muted small">추가 예정</span>
            <strong class="success">
              {preview.totals.notes_to_add}<span class="unit">개</span>
            </strong>
            <span class="total-sub muted small">카드 {preview.totals.cards_to_create}장</span>
          </div>
          <div class="total">
            <span class="total-label muted small">중복 건너뜀</span>
            <strong>{preview.totals.skipped}<span class="unit">행</span></strong>
          </div>
          <div class="total" class:has-error={preview.totals.errors > 0}>
            <span class="total-label muted small">오류</span>
            <strong class:danger={preview.totals.errors > 0}>
              {preview.totals.errors}<span class="unit">행</span>
            </strong>
          </div>
        </section>
        {#if preview.totals.warnings > 0}
          <p class="muted small warning-summary">경고 {preview.totals.warnings}건</p>
        {/if}

        <div class="section-head">
          <h2 id="import-preview-title">노트 미리보기</h2>
          <span class="muted small">
            {selectedDeck?.label ?? ''} · {selectedType?.name ?? ''}{#if currentVersionLabel}
              · {currentVersionLabel}{/if}
          </span>
        </div>

        <div class="table-scroll preview-table-wrap">
          <table class="preview-table" aria-labelledby="import-preview-title">
            <thead>
              <tr>
                <th scope="col">파일 행</th>
                {#each previewFields as field (field.id)}
                  <th scope="col">{field.name}</th>
                {/each}
                <th scope="col">태그</th>
                <th scope="col">상태</th>
              </tr>
            </thead>
            <tbody>
              {#each preview.rows as row (row.row_number)}
                <tr class="preview-row" class:error-row={row.action === 'error'}>
                  <td class="row-number">{row.row_number}</td>
                  {#each previewFields as field (field.id)}
                    {@const value = row.fields[field.id] ?? ''}
                    {#if value.trim().length === 0}
                      <td class:field-error={isErrorField(row, field.id)}>
                        {#if isErrorField(row, field.id)}
                          <span class="empty-value">비어 있음</span>
                        {:else}
                          <span class="muted">—</span>
                        {/if}
                      </td>
                    {:else}
                      <td class:field-error={isErrorField(row, field.id)}>
                        <span class="field-value">{value}</span>
                      </td>
                    {/if}
                  {/each}
                  <td class="tags-cell">
                    {#if row.tags.length > 0}
                      {row.tags.join(', ')}
                    {:else}
                      <span class="muted">—</span>
                    {/if}
                  </td>
                  <td class="status-cell">
                    <span class="status-with-dot {row.action}">
                      <span class="status-dot" aria-hidden="true"></span>
                      <span class="status-pill {row.action}">{previewStatusLabel(row)}</span>
                    </span>
                    {#if row.warnings.length > 0}
                      <span class="row-warning muted small">
                        {row.warnings.map(previewWarningText).join(' · ')}
                      </span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <p class="summary-note muted small">
          중복 및 오류 행을 제외하고 노트 {preview.totals.notes_to_add}개를 추가합니다.
        </p>

        {#if runError}
          <AlertBanner tone="alert" title="임포트를 실행하지 못했습니다">
            {runError}
          </AlertBanner>
        {/if}

        <div class="step-footer">
          <Button variant="secondary" disabled={running} onclick={backToSettings}>이전</Button>
          <Button
            variant="primary"
            loading={running}
            disabled={!canRun || running}
            onclick={() => void runImport()}
          >
            임포트 실행
          </Button>
        </div>
      </div>
    {:else}
      <div class="stack">
        <p class="muted">미리보기가 없습니다.</p>
        <div class="step-footer">
          <Button variant="secondary" onclick={backToSettings}>이전</Button>
        </div>
      </div>
    {/if}
  {:else if step === 'result'}
    <div class="stack result-stack">
      {#if result}
        <section class="result-hero" aria-labelledby="import-result-title">
          <span class="result-check" aria-hidden="true">
            <Icon name="check" size={28} />
          </span>
          <h2 id="import-result-title">노트 {result.summary.notes_added}개를 추가했습니다</h2>
          <p class="muted result-target">
            {selectedDeck?.label ?? ''} · {selectedType?.name ?? ''}{#if currentVersionLabel}
              · {currentVersionLabel}{/if}
          </p>
          <p class="visually-hidden" role="status">임포트를 완료했습니다.</p>
        </section>

        <section class="totals summary-band" aria-label="임포트 요약">
          <div class="total">
            <span class="total-label muted small">전체 행</span>
            <strong>{totalResultRows}<span class="unit">행</span></strong>
          </div>
          <div class="total">
            <span class="total-label muted small">추가 완료</span>
            <strong class="success">
              {result.summary.notes_added}<span class="unit">개</span>
            </strong>
            <span class="total-sub muted small">카드 {result.summary.cards_created}장</span>
          </div>
          <div class="total">
            <span class="total-label muted small">중복 건너뜀</span>
            <strong>{result.summary.skipped}<span class="unit">행</span></strong>
          </div>
          <div class="total" class:has-error={result.summary.errors > 0}>
            <span class="total-label muted small">오류</span>
            <strong class:danger={result.summary.errors > 0}>
              {result.summary.errors}<span class="unit">행</span>
            </strong>
          </div>
        </section>

        {#if result.error_count > 0}
          <section class="card error-result-card" aria-labelledby="import-error-result-title">
            <div class="section-head">
              <h3 id="import-error-result-title">오류 {result.error_count}행</h3>
              <!-- eslint-disable svelte/no-navigation-without-resolve -- import API CSV endpoint -->
              <a
                class="download-link"
                href={api.errorsCsvUrl(result.id)}
                download={`import-errors-${result.id}.csv`}
              >
                오류 행 CSV 다운로드
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </div>
            {#if errorRows.length > 0}
              <ul class="result-error-list">
                {#each errorRows as row (row.row_number)}
                  <li>
                    <strong>파일 {row.row_number}행</strong>
                    <div class="result-error-reasons">
                      {#each row.errors as error, errorIndex (`${row.row_number}:${errorIndex}`)}
                        <span>{previewErrorSentence(error)}</span>
                      {/each}
                    </div>
                  </li>
                {/each}
              </ul>
              {#if result.error_count > errorRows.length}
                <p class="muted small">나머지 오류는 오류 행 CSV에서 확인하세요.</p>
              {/if}
            {:else}
              <p class="muted small">오류 행은 오류 행 CSV에서 확인하세요.</p>
            {/if}
            <p class="muted small">오류 행 CSV를 수정한 뒤 해당 파일만 다시 가져오세요.</p>
          </section>
        {/if}

        <div class="result-actions">
          <Button variant="secondary" onclick={startOver}>다른 파일 가져오기</Button>
          <Button variant="primary" loading={navigating} onclick={() => void openNotesList()}>
            노트 목록으로
          </Button>
        </div>
      {:else}
        <AlertBanner tone="alert" title="결과가 없습니다">임포트를 다시 실행해 주세요.</AlertBanner>
        <div class="result-actions">
          <Button variant="secondary" onclick={startOver}>다른 파일 가져오기</Button>
          <Button variant="primary" onclick={() => void openNotesList()}>노트 목록으로</Button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .import-screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-3);
    width: 100%;
    max-width: 1120px;
    min-width: 0;
    margin: 0 auto;
    padding: var(--dims-space-4);
    color: var(--dims-ink);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
  }

  .online-chip {
    display: none;
    align-items: center;
    min-height: 24px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: 999px;
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .head-file {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .file-chip {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    min-width: 0;
  }

  .file-chip-name {
    color: var(--dims-ink);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .steps {
    list-style: none;
    margin: 0;
    padding: 18px 28px;
    display: flex;
    align-items: center;
    gap: 0;
    min-width: 0;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .steps li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .steps li:not(:last-child) {
    flex: 1 1 auto;
  }

  .steps li.active {
    color: var(--dims-ink);
  }

  .steps li.done {
    color: var(--dims-ink);
  }

  .steps li:not(:last-child)::after {
    content: '';
    flex: 1 1 40px;
    min-width: 16px;
    height: 1px;
    margin: 0 var(--dims-space-2);
    background: var(--dims-border);
  }

  .step-marker {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: 0 0 auto;
    border-radius: 999px;
    background: var(--dims-active);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .step-marker.active {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .step-marker.done {
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .step-label {
    white-space: nowrap;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .file-step {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    padding: var(--dims-space-4) var(--dims-space-2);
    border: 1px dashed var(--dims-border-strong);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    text-align: center;
    min-width: 0;
  }

  .dropzone.dragging {
    border-color: var(--dims-ink);
    background: var(--dims-active);
  }

  .upload-badge {
    display: inline-grid;
    place-items: center;
    width: 54px;
    height: 54px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .upload-icon {
    width: 28px;
    height: 28px;
  }

  .drop-title {
    font-size: var(--dims-text-lg);
    font-weight: 700;
    color: var(--dims-ink);
  }

  .drop-limits {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .mobile-only {
    display: none;
  }

  .hint {
    max-width: 46ch;
  }

  .loading {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .format-example {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .guide-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    min-width: 0;
  }

  .guide-card h2 {
    font-size: var(--dims-text-sm);
  }

  .table-scroll {
    width: 100%;
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: top;
  }

  th {
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  tbody tr:last-child td {
    border-bottom: 0;
  }

  .example-table tbody td {
    color: var(--dims-body);
  }

  .example-table tbody td:first-child {
    color: var(--dims-ink);
    font-weight: 600;
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
    padding-bottom: var(--dims-space-1);
    border-bottom: 1px solid var(--dims-line);
  }

  .settings-section,
  .mapping-section {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .settings-row {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .field,
  .tags-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .field > span,
  .field-head {
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .field-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: flex-start;
    gap: 6px;
    min-width: 0;
  }

  .version-note {
    font-size: var(--dims-text-xs);
    font-weight: 500;
    color: var(--dims-ink-muted);
    white-space: nowrap;
  }

  .field select,
  select {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: var(--dims-field-h);
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
  }

  .duplicate-hint {
    margin-top: -6px;
  }

  .tags-header-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: start;
    min-width: 0;
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-field-h);
    font-size: var(--dims-text-sm);
  }

  .header-check {
    padding-top: 18px;
  }

  .check input {
    width: 20px;
    height: 20px;
    flex: 0 0 auto;
  }

  .tags-field :global(input) {
    min-width: 0;
    max-width: 100%;
  }

  .mapping-table {
    min-width: 560px;
    table-layout: fixed;
  }

  .mapping-table th:nth-child(1),
  .mapping-table td:nth-child(1) {
    width: 26%;
  }

  .mapping-table th:nth-child(2),
  .mapping-table td:nth-child(2) {
    width: 34%;
  }

  .mapping-table th:nth-child(3),
  .mapping-table td:nth-child(3) {
    width: 40%;
  }

  .mapping-column {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .mapping-col {
    font-size: var(--dims-text-xs);
  }

  .mapping-sample {
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .mapping-target {
    align-items: center;
    gap: var(--dims-space-1);
  }

  .mapping-arrow {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .mapping-select-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .mapping-select-wrap select {
    min-height: var(--dims-field-compact-h);
    font-size: var(--dims-text-sm);
  }

  .auto-badge {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .error-list {
    margin: 0;
    padding-left: 18px;
  }

  .step-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding-top: var(--dims-space-1);
    min-width: 0;
  }

  .totals {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
    min-width: 0;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    padding: var(--dims-space-2) 0;
  }

  .total {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: 0 var(--dims-space-2);
    border-left: 1px solid var(--dims-line);
  }

  .total:first-child {
    border-left: 0;
  }

  .total-label {
    font-size: var(--dims-text-xs);
  }

  .total strong {
    font-size: var(--dims-text-xl);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
    color: var(--dims-ink);
  }

  .total strong .unit {
    margin-left: 4px;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .total strong.success {
    color: var(--dims-review);
  }

  .total strong.danger {
    color: var(--dims-danger);
  }

  .total strong.success .unit,
  .total strong.danger .unit {
    color: inherit;
  }

  .total-sub {
    font-size: var(--dims-text-xs);
  }

  .warning-summary {
    margin-top: calc(var(--dims-space-1) * -1);
  }

  .preview-table {
    min-width: 640px;
  }

  .preview-table th:first-child,
  .preview-table td:first-child {
    width: 72px;
    white-space: nowrap;
  }

  .preview-table th:last-child,
  .preview-table td:last-child {
    min-width: 150px;
  }

  .preview-row.error-row td {
    background: var(--dims-surface-alert);
  }

  .preview-row.error-row .row-number {
    color: var(--dims-danger);
  }

  .field-value {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .empty-value,
  .preview-row .field-error {
    color: var(--dims-danger);
    font-weight: 600;
  }

  .row-number {
    color: var(--dims-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .tags-cell {
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .status-cell {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .status-with-dot {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--dims-border-strong);
    flex: 0 0 auto;
  }

  .status-with-dot.add .status-dot {
    background: var(--dims-review);
  }

  .status-with-dot.error .status-dot {
    background: var(--dims-danger);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0;
    border-radius: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .status-pill.add {
    color: var(--dims-review);
  }

  .status-pill.skip {
    color: var(--dims-ink-muted);
  }

  .status-pill.error {
    color: var(--dims-danger);
  }

  .row-warning {
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
  }

  .summary-note {
    margin-top: -6px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
    padding: var(--dims-space-2);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  .result-stack {
    gap: var(--dims-space-3);
  }

  .result-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0;
    text-align: center;
  }

  .result-check {
    display: inline-grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 999px;
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .result-hero h2 {
    font-size: var(--dims-text-xl);
    color: var(--dims-ink);
  }

  .result-target {
    font-size: var(--dims-text-sm);
  }

  .error-result-card {
    gap: var(--dims-space-1);
  }

  .download-link {
    display: inline-flex;
    align-items: center;
    min-height: var(--dims-button-h);
    padding: 0 14px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .download-link:hover {
    background: var(--dims-soft);
  }

  .result-error-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .result-error-list li {
    display: grid;
    grid-template-columns: minmax(88px, 140px) minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: start;
    padding: var(--dims-space-1) 0;
  }

  .result-error-list strong {
    color: var(--dims-ink);
  }

  .result-error-reasons {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--dims-body);
  }

  .result-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--dims-space-1);
  }

  .options-skeleton {
    min-height: 320px;
  }

  .skeleton {
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  @media (max-width: 767px) {
    .import-screen {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }

    .online-chip {
      display: inline-flex;
    }

    .head {
      align-items: center;
    }

    .head-file {
      width: 100%;
      justify-content: flex-start;
    }

    .steps {
      padding: 5px;
      gap: 2px;
      border: 1px solid var(--dims-line);
      background: var(--dims-paper);
    }

    .steps li,
    .steps li:not(:last-child) {
      flex: 1 1 0;
      justify-content: center;
      gap: 4px;
      padding: 4px 2px;
      border-radius: 999px;
      font-size: var(--dims-text-xs);
      white-space: nowrap;
    }

    .steps li.active {
      background: var(--dims-soft);
    }

    .steps li:not(:last-child)::after {
      display: none;
    }

    .step-marker {
      width: 18px;
      height: 18px;
      font-size: 10px;
    }

    .step-label {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .desktop-only {
      display: none;
    }

    .mobile-only {
      display: inline;
    }

    .dropzone {
      padding: var(--dims-space-3) var(--dims-space-2);
    }

    .upload-badge {
      width: 44px;
      height: 44px;
      font-size: var(--dims-text-xs);
      font-weight: 700;
    }

    .drop-title {
      font-size: var(--dims-text-md);
    }

    .drop-limits {
      font-size: var(--dims-text-xs);
    }

    .format-example {
      display: none;
    }

    .settings-row,
    .tags-header-row {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--dims-space-1);
    }

    .header-check {
      padding-top: 0;
    }

    .mapping-scroll {
      border: 0;
      background: transparent;
      overflow: visible;
    }

    .mapping-table {
      min-width: 0;
      table-layout: auto;
    }

    .mapping-table thead {
      display: none;
    }

    .mapping-table,
    .mapping-table tbody,
    .mapping-table tr,
    .mapping-table td {
      display: block;
      width: 100%;
    }

    .mapping-table tr.mapping-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: var(--dims-space-1);
      padding: 10px;
      border: 1px solid var(--dims-border);
      border-radius: var(--dims-radius);
      background: var(--dims-soft);
    }

    .mapping-table td {
      border: 0;
      padding: 0;
    }

    .mapping-target {
      display: flex;
    }

    .mapping-arrow {
      display: none;
    }

    .totals {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      row-gap: var(--dims-space-2);
    }

    .total:nth-child(odd) {
      border-left: 0;
    }

    .step-footer {
      flex-wrap: nowrap;
    }

    .step-footer :global(.btn),
    .result-actions :global(.btn) {
      flex: 1 1 0;
    }

    .result-error-list li {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }

    .section-head {
      align-items: flex-start;
    }
  }
</style>
