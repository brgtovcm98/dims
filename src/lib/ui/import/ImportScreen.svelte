<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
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
    type RunResult,
    type UploadResult
  } from './contract.js';
  import {
    autoMapColumns,
    buildImportOptions,
    buildLocalImportOptions,
    conflictCurrentVersionId,
    DELIMITER_OPTIONS,
    delimiterLabel,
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
  import { renderPreviewRows, type PreviewRenderedRow } from './preview.js';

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
    { id: 'file', label: '파일' },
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
  let renderedRows = $state<PreviewRenderedRow[]>([]);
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
  let renderingPreview = $state(false);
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
    !renderingPreview &&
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
    renderedRows = [];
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
    renderedRows = [];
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
    renderedRows = [];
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

  function onVersionChange(event: Event): void {
    selectedVersionId = (event.currentTarget as HTMLSelectElement).value;
    definition =
      selectedType?.versions.find((item) => item.id === selectedVersionId)?.definition ?? null;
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
    const targetDefinition = definition;
    const targetTypeId = selectedTypeId;
    const targetVersionId = selectedVersionId;
    const targetDeckName = selectedDeck?.label ?? '';
    const targetTags = [...commonTags];
    try {
      const response = await api.preview(job.id, buildOptions());
      preview = response;
      step = transitionImportStep(step, 'preview_success');
      await renderPreview(response, {
        definition: targetDefinition,
        typeId: targetTypeId,
        versionId: targetVersionId,
        deckName: targetDeckName,
        tags: targetTags
      });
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

  async function renderPreview(
    response: PreviewResult,
    target: {
      definition: NoteTypeDefinition;
      typeId: string;
      versionId: string;
      deckName: string;
      tags: string[];
    }
  ): Promise<void> {
    renderingPreview = true;
    try {
      renderedRows = await renderPreviewRows({
        rows: response.rows,
        typeId: target.typeId,
        versionId: target.versionId,
        definition: target.definition,
        deckName: target.deckName,
        commonTags: target.tags
      });
    } catch (cause) {
      previewError = cause instanceof Error ? cause.message : '미리보기를 그리지 못했습니다.';
    } finally {
      renderingPreview = false;
    }
  }

  async function handleVersionConflict(cause: unknown): Promise<void> {
    preview = null;
    renderedRows = [];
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
    if (running || previewing || renderingPreview) return;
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
    renderedRows = [];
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

  function actionLabel(action: PreviewRenderedRow['action']): string {
    if (action === 'add') return '추가';
    if (action === 'skip') return '건너뜀';
    return '오류';
  }

  function previewFieldLabel(fieldId: string | null): string {
    if (!fieldId) return '행';
    return fieldNames.get(fieldId) ?? fieldId;
  }
</script>

<svelte:head>
  <title>CSV/TSV 임포트 · Dims</title>
</svelte:head>

<div class="import-screen">
  <header class="head">
    <p class="muted eyebrow">온라인 전용</p>
    <h1>CSV/TSV 임포트</h1>
    <p class="muted sub">파일을 고르고, 대상을 설정한 뒤 미리보기를 확인하고 가져옵니다.</p>
  </header>

  <ol class="steps" aria-label="임포트 단계">
    {#each STEPS as item, index (item.id)}
      <li
        class:active={step === item.id}
        class:done={index < stepIndex}
        aria-current={step === item.id ? 'step' : undefined}
      >
        <span class="step-num" aria-hidden="true">{index + 1}</span>
        <span>{item.label}</span>
      </li>
    {/each}
  </ol>

  {#if step === 'file'}
    <section class="card file-card" aria-labelledby="import-file-title">
      <h2 id="import-file-title">파일 선택</h2>
      <p class="muted small">
        CSV/TSV · 최대 {IMPORT_LIMIT_LABELS.bytes} · {IMPORT_LIMIT_LABELS.rows} 행 ·
        {IMPORT_LIMIT_LABELS.columns}개 열 · UTF-8(BOM 허용). 인코딩이 UTF-8이 아니면 오류로
        안내합니다.
      </p>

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
        <p class="drop-title">CSV/TSV 파일을 여기에 끌어 놓으세요.</p>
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
          파일 선택
        </Button>
        <p class="hint muted small">
          {IMPORT_LIMIT_LABELS.bytes}를 넘는 파일은 선택 즉시 안내하며, {IMPORT_LIMIT_LABELS.rows}
          행·{IMPORT_LIMIT_LABELS.columns}개 열 초과는 서버가 거절합니다.
        </p>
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

        {#if job}
          <section class="card file-summary" aria-label="선택한 파일">
            <div class="file-summary-main">
              <strong>{job.filename}</strong>
              <span class="muted small">
                {rowCount}행 · 구분자 {delimiterLabel(job.delimiter)} · 파일 크기 {(
                  (file?.size ?? 0) / 1024
                ).toFixed(0)}KB
              </span>
            </div>
            <Button variant="secondary" onclick={backToFile}>다른 파일 선택</Button>
          </section>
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

        <section class="card" aria-labelledby="import-settings-title">
          <h2 id="import-settings-title">설정</h2>
          {#if unsyncedTypeNames}
            <p class="muted small">동기화 필요 유형: {unsyncedTypeNames}</p>
          {/if}

          <div class="grid-2">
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

          <div class="grid-2">
            <label class="field">
              <span>대상 노트 유형</span>
              <select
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
            </label>
            <label class="field">
              <span>대상 버전</span>
              <select
                bind:value={selectedVersionId}
                disabled={refreshing || uploading || !selectedType}
                onchange={onVersionChange}
              >
                {#if !selectedType || selectedType.versions.length === 0}
                  <option value="">버전이 없습니다</option>
                {/if}
                {#each selectedType?.versions ?? [] as version (version.id)}
                  <option value={version.id} disabled={!version.synced}>
                    {version.label}{version.synced ? '' : ' (동기화 필요)'}
                  </option>
                {/each}
              </select>
            </label>
            <label class="field">
              <span>대상 덱</span>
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
            <div class="field tags-field">
              <TextField
                label="공통 태그"
                bind:value={commonTagsInput}
                placeholder="예: 영어, jlpt-n5"
                hint="모든 행에 붙일 태그 · 쉼표 또는 공백으로 구분"
                onenter={() => clearPreviewState()}
              />
            </div>
          </div>

          {#if !hasSyncedDeck && !localLoading}
            <AlertBanner tone="warning" title="동기화된 덱이 없습니다">
              덱을 만들고 동기화한 뒤 임포트할 수 있습니다.
            </AlertBanner>
          {/if}

          <fieldset class="duplicate-group">
            <legend>중복 동작</legend>
            <div class="duplicate-options">
              {#each DUPLICATE_OPTIONS as option (option.id)}
                <label class="choice">
                  <input
                    type="radio"
                    name="import-duplicate"
                    value={option.id}
                    checked={duplicate === option.id}
                    onchange={() => onDuplicateChange(option.id)}
                  />
                  <span class="choice-body">
                    <strong>{option.label}</strong>
                    <span class="muted small">{option.hint}</span>
                  </span>
                </label>
              {/each}
            </div>
          </fieldset>
        </section>

        <section class="card" aria-labelledby="import-mapping-title">
          <h2 id="import-mapping-title">열 매핑</h2>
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

            <div class="mapping-list">
              {#each columns as column, index (column.index ?? index)}
                {@const current = mappingAt(index)}
                <div class="mapping-row">
                  <div class="mapping-info">
                    <div class="mapping-title">
                      <span class="mapping-col">열 {index + 1}</span>
                      <strong>{column.header ?? '(헤더 없음)'}</strong>
                    </div>
                    {#if sampleRows[0]?.[column.index] !== undefined}
                      <span class="muted small sample">{sampleRows[0][column.index]}</span>
                    {/if}
                    {#if current.kind !== 'ignore' && mappingEquals(current, autoMapping[index])}
                      <span class="auto-badge">자동 매핑</span>
                    {/if}
                  </div>
                  <label class="field mapping-select">
                    <span class="visually-hidden">열 {index + 1} 매핑</span>
                    <select
                      disabled={refreshing || !definition}
                      onchange={(event) =>
                        onMappingChange(index, (event.currentTarget as HTMLSelectElement).value)}
                    >
                      <option value="ignore" selected={current.kind === 'ignore'}>무시</option>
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
                  </label>
                </div>
              {/each}
            </div>
          {/if}
        </section>

        {#if refreshing}
          <p class="muted small" role="status">구분자와 헤더 설정을 다시 적용하는 중…</p>
        {/if}

        <div class="actions">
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
        <div class="preview-head">
          <div>
            <h2>미리보기</h2>
            <p class="muted small">
              {preview.row_count}행 중 처음 {preview.rows.length}행을 표시합니다.
            </p>
          </div>
          <Button variant="secondary" onclick={backToSettings}>설정으로 돌아가기</Button>
        </div>

        <section class="totals" aria-label="예상 결과">
          <div class="total">
            <span class="muted small">추가 노트</span>
            <strong>{preview.totals.notes_to_add}</strong>
          </div>
          <div class="total">
            <span class="muted small">생성 카드</span>
            <strong>{preview.totals.cards_to_create}</strong>
          </div>
          <div class="total">
            <span class="muted small">건너뜀</span>
            <strong>{preview.totals.skipped}</strong>
          </div>
          <div class="total">
            <span class="muted small">오류</span>
            <strong>{preview.totals.errors}</strong>
          </div>
        </section>
        {#if preview.totals.warnings > 0}
          <p class="muted small">경고 {preview.totals.warnings}건</p>
        {/if}

        {#if errorRows.length > 0}
          <section class="card error-rows-card" aria-labelledby="import-error-rows-title">
            <h3 id="import-error-rows-title">오류 행 ({errorRows.length})</h3>
            <ul class="error-rows">
              {#each errorRows as row (row.row_number)}
                <li>
                  <strong>{row.row_number}행</strong>
                  {#each row.errors as error, errorIndex (`${row.row_number}:${errorIndex}`)}
                    <span>{previewFieldLabel(error.field_id)}: {error.reason}</span>
                  {/each}
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        <section class="card" aria-labelledby="import-rendered-title">
          <h3 id="import-rendered-title">처음 {preview.rows.length}행 렌더링</h3>
          {#if renderingPreview}
            <p class="muted" role="status">미리보기를 그리는 중…</p>
          {/if}
          <div class="preview-list">
            {#each renderedRows as row (row.rowNumber)}
              {#if row.action !== 'error'}
                <article class="preview-row">
                  <header class="preview-row-head">
                    <strong>{row.rowNumber}행</strong>
                    <span class="status-pill {row.action}">{actionLabel(row.action)}</span>
                    {#if row.tags.length > 0}
                      <span class="muted small">{row.tags.join(', ')}</span>
                    {/if}
                  </header>
                  {#if row.warnings.length > 0}
                    <ul class="warning-list">
                      {#each row.warnings as warning, warningIndex (`w:${warningIndex}`)}
                        <li>{warning}</li>
                      {/each}
                    </ul>
                  {/if}
                  {#each row.cards as card (card.key)}
                    <div class="rendered-card">
                      <div class="muted small rendered-label">{card.label}</div>
                      <div class="card-faces">
                        <div class="face">
                          <span class="face-label">앞면</span>
                          <CardView
                            html={card.front}
                            mode={card.mode}
                            face="front"
                            css={card.css}
                            db={runtimeDb}
                            online={app.online}
                          />
                        </div>
                        <div class="face">
                          <span class="face-label">뒷면</span>
                          <CardView
                            html={card.back}
                            mode={card.mode}
                            face="back"
                            css={card.css}
                            db={runtimeDb}
                            online={app.online}
                          />
                        </div>
                      </div>
                    </div>
                  {/each}
                  {#if row.cards.length === 0}
                    <p class="muted small">생성되는 카드가 없습니다.</p>
                  {/if}
                </article>
              {/if}
            {/each}
          </div>
        </section>

        {#if runError}
          <AlertBanner tone="alert" title="임포트를 실행하지 못했습니다">
            {runError}
          </AlertBanner>
        {/if}

        <div class="actions sticky-actions">
          <Button variant="secondary" disabled={running} onclick={backToSettings}>
            설정으로 돌아가기
          </Button>
          <Button
            variant="primary"
            loading={running}
            disabled={!canRun || running}
            onclick={() => void runImport()}
          >
            실행
          </Button>
        </div>
      </div>
    {:else}
      <div class="stack">
        <p class="muted">미리보기가 없습니다.</p>
        <div class="actions">
          <Button variant="secondary" onclick={backToSettings}>설정으로 돌아가기</Button>
        </div>
      </div>
    {/if}
  {:else if step === 'result'}
    <div class="stack">
      {#if result}
        <section class="card result-card" aria-labelledby="import-result-title">
          <h2 id="import-result-title">임포트 결과</h2>
          <p role="status">임포트를 완료했습니다.</p>
          <dl class="result-rows">
            <div class="result-row">
              <dt>추가한 노트</dt>
              <dd>{result.summary.notes_added}</dd>
            </div>
            <div class="result-row">
              <dt>생성한 카드</dt>
              <dd>{result.summary.cards_created}</dd>
            </div>
            <div class="result-row">
              <dt>건너뜀</dt>
              <dd>{result.summary.skipped}</dd>
            </div>
            <div class="result-row">
              <dt>오류</dt>
              <dd>{result.summary.errors}</dd>
            </div>
          </dl>
          {#if result.error_count > 0}
            <div>
              <!-- eslint-disable svelte/no-navigation-without-resolve -- import API CSV endpoint -->
              <a
                class="download-link"
                href={api.errorsCsvUrl(result.id)}
                download={`import-errors-${result.id}.csv`}
              >
                오류 행 CSV 다운로드 ({result.error_count}건)
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
            </div>
          {:else}
            <p class="muted small">오류 행이 없습니다.</p>
          {/if}
          <div class="actions">
            <Button variant="primary" loading={navigating} onclick={() => void openNotesList()}>
              노트 목록으로
            </Button>
          </div>
        </section>
      {:else}
        <AlertBanner tone="alert" title="결과가 없습니다">임포트를 다시 실행해 주세요.</AlertBanner>
        <div class="actions">
          <Button variant="secondary" onclick={() => void openNotesList()}>노트 목록으로</Button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .import-screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    width: 100%;
    max-width: 1120px;
    min-width: 0;
    margin: 0 auto;
    padding: var(--dims-space-4);
    color: var(--dims-ink);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .eyebrow {
    font-size: var(--dims-text-xs);
    font-weight: 650;
  }

  .sub {
    font-size: var(--dims-text-sm);
  }

  .steps {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .steps li {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    min-height: var(--dims-button-h);
    padding: 4px 8px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    text-align: center;
  }

  .steps li.active {
    border-color: var(--dims-ink);
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .steps li.done {
    color: var(--dims-review);
    border-color: color-mix(in srgb, var(--dims-review) 35%, var(--dims-border));
  }

  .step-num {
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 999px;
    background: var(--dims-soft);
    font-size: var(--dims-text-xs);
    flex: 0 0 auto;
  }

  .steps li.active .step-num {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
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

  .small {
    font-size: var(--dims-text-xs);
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    padding: var(--dims-space-4) var(--dims-space-2);
    border: 1px dashed var(--dims-border-strong);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    text-align: center;
    min-width: 0;
  }

  .dropzone.dragging {
    border-color: var(--dims-ink);
    background: var(--dims-active);
  }

  .drop-title {
    font-weight: 650;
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

  .file-summary {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .file-summary-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .file-summary-main strong {
    overflow-wrap: anywhere;
  }

  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-2);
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

  .field > span {
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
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

  .check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-field-h);
    padding-top: 18px;
    font-size: var(--dims-text-sm);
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

  .duplicate-group {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .duplicate-group legend {
    padding: 0;
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .duplicate-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .choice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
    padding: 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    cursor: pointer;
  }

  .choice:has(input:checked) {
    border-color: var(--dims-ink);
    background: var(--dims-soft);
  }

  .choice input {
    margin-top: 3px;
    flex: 0 0 auto;
  }

  .choice-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .mapping-list {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .mapping-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: center;
    min-width: 0;
    padding: 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
  }

  .mapping-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    align-items: flex-start;
    min-width: 0;
  }

  .mapping-title {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .mapping-title strong {
    overflow-wrap: anywhere;
  }

  .mapping-col {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .sample {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .auto-badge {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .mapping-select {
    min-width: 0;
  }

  .error-list {
    margin: 0;
    padding-left: 18px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .sticky-actions {
    position: sticky;
    bottom: 0;
    padding: var(--dims-space-1) 0;
    background: var(--dims-canvas);
  }

  .preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .totals {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .total {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .total strong {
    font-size: var(--dims-text-xl);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }

  .error-rows {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-sm);
  }

  .error-rows li {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .preview-list {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .preview-row {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .preview-row-head {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
    min-width: 0;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--dims-active);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .status-pill.add {
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .status-pill.error {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .warning-list {
    margin: 0;
    padding-left: 18px;
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
  }

  .rendered-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .rendered-label {
    font-weight: 600;
  }

  .card-faces {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .face {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    padding: var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    overflow-wrap: anywhere;
  }

  .face-label {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    font-weight: 600;
  }

  .result-rows {
    margin: 0;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .result-row {
    display: flex;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: 8px 0;
    border-bottom: 1px solid var(--dims-border);
    font-size: var(--dims-text-sm);
  }

  .result-row:last-child {
    border-bottom: 0;
  }

  .result-row dt {
    color: var(--dims-ink-muted);
  }

  .result-row dd {
    margin: 0;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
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
  }

  .download-link:hover {
    background: var(--dims-soft);
  }

  .options-skeleton {
    min-height: 320px;
  }

  @media (max-width: 767px) {
    .import-screen {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
    }

    .steps li {
      flex-direction: column;
      gap: 2px;
      font-size: var(--dims-text-xs);
      padding: 4px;
    }

    .grid-2,
    .duplicate-options,
    .mapping-row,
    .card-faces {
      grid-template-columns: minmax(0, 1fr);
    }

    .check {
      padding-top: 0;
    }

    .totals {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .actions > :global(button),
    .actions > :global(a) {
      flex: 1 1 auto;
    }

    .sticky-actions {
      bottom: calc(84px + env(safe-area-inset-bottom));
    }
  }
</style>
