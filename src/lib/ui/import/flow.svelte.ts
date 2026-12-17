/**
 * P06 import screen flow state (H P06, D 5절, J 8절).
 *
 * Owns the four-step state, API calls and local option refresh. Child
 * components render the current step from this object; pure calculations and
 * display strings live in `model.ts`.
 */
import type { DimsDB } from '#lib/client/index.js';
import { parseImportDocument, sampleRows as sampleImportRows } from '#lib/core/import/index.js';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import {
  createHttpImportApi,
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
  cloneColumnMaps,
  conflictCurrentVersionId,
  decodeDelimiterChoice,
  DUPLICATE_OPTIONS,
  errorPreviewRows,
  fieldNameMap,
  fieldRequiredSet,
  IMPORT_ERROR_MESSAGES,
  IMPORT_STEPS,
  importErrorMessage,
  isMappingValidationError,
  isRetryableUploadError,
  isVersionConflict,
  mappingForUpload,
  normalizeSuggestedMapping,
  openNotesAfterPull,
  parseCommonTags,
  parseMappingValue,
  syncStateMessage,
  totalResultRows,
  transitionImportStep,
  validateLocalFile,
  validateMapping,
  type ImportStep,
  type LocalImportDeckOption,
  type LocalImportTypeOption
} from './model.js';

export type SyncRequester = () => Promise<{ state: string }>;

export interface ImportFlowOptions {
  api?: ImportApi;
  openNotes?: () => Promise<void>;
  requestSync?: SyncRequester;
  navigateToNotes: () => Promise<void> | void;
  notify?: (message: string) => void;
}

type PreviewShape = {
  columns: ImportColumn[];
  sampleRows: string[][];
  rowCount: number;
  delimiter: Delimiter;
  hasHeader: boolean;
};

export class ImportFlowState {
  private readonly api: ImportApi;
  private readonly openNotes: (() => Promise<void>) | undefined;
  private readonly requestSync: SyncRequester | undefined;
  private readonly navigateToNotes: () => Promise<void> | void;
  private readonly notify: ((message: string) => void) | undefined;

  step = $state<ImportStep>('file');
  runtimeDb = $state<DimsDB | undefined>();

  file = $state<File | null>(null);
  job = $state<UploadResult | null>(null);
  columns = $state<ImportColumn[]>([]);
  sampleRows = $state<string[][]>([]);
  rowCount = $state(0);
  delimiterChoice = $state<DelimiterChoice>('auto');
  hasHeader = $state(true);
  mapping = $state<ColumnMap[]>([]);
  autoMapping = $state<ColumnMap[]>([]);

  types = $state<LocalImportTypeOption[]>([]);
  decks = $state<LocalImportDeckOption[]>([]);
  selectedTypeId = $state('');
  selectedVersionId = $state('');
  definition = $state<NoteTypeDefinition | null>(null);
  selectedDeckId = $state('');
  commonTagsInput = $state('');
  duplicate = $state<DuplicateMode>('skip');

  preview = $state<PreviewResult | null>(null);
  result = $state<RunResult | null>(null);

  localLoading = $state(true);
  localError = $state('');
  showLocalSkeleton = $state(false);
  uploadError = $state('');
  retryFile = $state<File | null>(null);
  uploading = $state(false);
  refreshing = $state(false);
  settingsError = $state('');
  settingsNotice = $state('');
  previewing = $state(false);
  previewError = $state('');
  running = $state(false);
  runError = $state('');
  conflictMessage = $state('');
  syncMessage = $state('');
  syncing = $state(false);
  navigating = $state(false);

  private localLoadPromise: Promise<void> | null = null;

  constructor(options: ImportFlowOptions) {
    this.api = options.api ?? createHttpImportApi();
    this.openNotes = options.openNotes;
    this.requestSync = options.requestSync;
    this.navigateToNotes = options.navigateToNotes;
    this.notify = options.notify;
  }

  get stepIndex(): number {
    return IMPORT_STEPS.findIndex((item) => item.id === this.step);
  }

  get selectedType(): LocalImportTypeOption | undefined {
    return this.types.find((item) => item.id === this.selectedTypeId);
  }

  get selectedVersion() {
    return this.selectedType?.versions.find((item) => item.id === this.selectedVersionId);
  }

  get selectedDeck(): LocalImportDeckOption | undefined {
    return this.decks.find((item) => item.id === this.selectedDeckId);
  }

  get deckPickerOptions() {
    return this.decks.map((deck) => ({
      id: deck.id,
      label: deck.label,
      group: deck.group,
      disabled: !deck.synced,
      suffix: deck.synced ? undefined : ' (동기화 필요)'
    }));
  }

  get currentVersionLabel(): string {
    const version = this.selectedVersion;
    return version ? version.label.replace(/\s*\(현재\)\s*$/, '') : '';
  }

  get previewFields() {
    return this.definition?.fields ?? [];
  }

  get duplicateHint(): string {
    return DUPLICATE_OPTIONS.find((option) => option.id === this.duplicate)?.hint ?? '';
  }

  get typeSynced(): boolean {
    return Boolean(this.selectedType?.synced && this.selectedVersion?.synced);
  }

  get commonTags(): string[] {
    return parseCommonTags(this.commonTagsInput);
  }

  get mappingIssues() {
    return validateMapping({
      columns: this.columns,
      mapping: this.mapping,
      definition: this.definition,
      typeId: this.selectedTypeId
    });
  }

  get requiredIds(): Set<string> {
    return fieldRequiredSet(this.selectedTypeId, this.definition);
  }

  get fieldNames(): Map<string, string> {
    return fieldNameMap(this.definition);
  }

  get hasSyncedType(): boolean {
    return this.types.some((item) => item.synced);
  }

  get hasSyncedDeck(): boolean {
    return this.decks.some((item) => item.synced);
  }

  get unsyncedTypeNames(): string {
    return this.types
      .filter((item) => !item.synced)
      .map((item) => item.name)
      .join(', ');
  }

  get canRequestPreview(): boolean {
    return (
      !this.localLoading &&
      Boolean(
        this.job &&
        this.definition &&
        this.columns.length > 0 &&
        this.typeSynced &&
        this.selectedDeck?.synced &&
        this.mappingIssues.length === 0 &&
        !this.previewing &&
        !this.refreshing
      )
    );
  }

  get canRun(): boolean {
    return Boolean(
      this.job &&
      this.preview &&
      this.definition &&
      this.typeSynced &&
      this.selectedDeck?.synced &&
      this.mappingIssues.length === 0 &&
      !this.running &&
      !this.previewing
    );
  }

  get errorRows() {
    return errorPreviewRows(this.preview);
  }

  get totalResultRows(): number {
    return totalResultRows(this.result);
  }

  start(): () => void {
    this.runtimeDb = getRuntime().db;
    const timer = window.setTimeout(() => (this.showLocalSkeleton = true), 300);
    void this.startLocalLoad();
    return () => window.clearTimeout(timer);
  }

  startLocalLoad(): Promise<void> {
    this.localLoadPromise = this.loadLocalOptions();
    return this.localLoadPromise;
  }

  private async ensureLocalOptions(): Promise<void> {
    if (this.localLoadPromise) await this.localLoadPromise;
    else await this.startLocalLoad();
    if (this.localError) await this.startLocalLoad();
  }

  async loadLocalOptions(): Promise<void> {
    this.localLoading = true;
    this.localError = '';
    try {
      const db = this.runtimeDb ?? getRuntime().db;
      this.runtimeDb = db;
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
      this.types = options.types;
      this.decks = options.decks;
      this.syncSelections();
    } catch (cause) {
      this.localError =
        cause instanceof Error ? cause.message : '로컬 데이터를 불러오지 못했습니다.';
    } finally {
      this.localLoading = false;
    }
  }

  private syncSelections(): void {
    let type = this.types.find((item) => item.id === this.selectedTypeId);
    if (!type) {
      type =
        this.types.find((item) => item.id === 'basic' && item.synced) ??
        this.types.find((item) => item.synced) ??
        this.types.find((item) => item.id === 'basic') ??
        this.types[0];
    }
    this.selectedTypeId = type?.id ?? '';

    const version =
      type?.versions.find((item) => item.id === type.currentVersionId) ?? type?.versions[0];
    this.selectedVersionId = version?.id ?? '';
    this.definition = version?.definition ?? null;

    let deck = this.decks.find((item) => item.id === this.selectedDeckId);
    if (!deck) deck = this.decks.find((item) => item.synced) ?? this.decks[0];
    this.selectedDeckId = deck?.id ?? '';
  }

  private resetMapping(useServerSuggestion = false): void {
    if (!this.definition) {
      this.autoMapping = this.columns.map(() => ({ kind: 'ignore' as const }));
      this.mapping = cloneColumnMaps(this.autoMapping);
      return;
    }
    const suggested =
      useServerSuggestion && this.job
        ? normalizeSuggestedMapping(this.job.suggested_mapping, this.columns, this.definition)
        : null;
    const auto =
      suggested ??
      autoMapColumns({
        columns: this.columns,
        definition: this.definition,
        typeId: this.selectedTypeId
      });
    this.autoMapping = cloneColumnMaps(auto);
    this.mapping = cloneColumnMaps(auto);
  }

  private applyUploadResponse(response: UploadResult): void {
    this.job = response;
    this.columns = response.columns;
    this.sampleRows = response.sample_rows;
    this.rowCount = response.row_count;
    this.hasHeader = response.has_header;
    this.delimiterChoice = response.delimiter;
    this.preview = null;
    this.previewError = '';
    this.runError = '';
    this.conflictMessage = '';
    this.settingsError = '';
    this.settingsNotice = '';

    if (
      !this.selectedType ||
      !this.selectedType.synced ||
      !this.selectedVersion ||
      !this.selectedVersion.synced
    ) {
      const preferredType =
        this.types.find((item) => item.id === response.notetype_id && item.synced) ??
        this.types.find((item) => item.id === 'basic' && item.synced) ??
        this.types.find((item) => item.synced);
      if (preferredType) {
        this.selectedTypeId = preferredType.id;
        const preferredVersion =
          preferredType.versions.find(
            (item) => item.id === preferredType.currentVersionId && item.synced
          ) ?? preferredType.versions[0];
        this.selectedVersionId = preferredVersion?.id ?? '';
        this.definition = preferredVersion?.definition ?? null;
      }
    }

    const auto = mappingForUpload(
      response,
      this.selectedTypeId,
      this.selectedVersionId,
      this.definition
    );
    this.autoMapping = cloneColumnMaps(auto);
    this.mapping = cloneColumnMaps(auto);
  }

  clearPreviewState(): void {
    this.preview = null;
    this.previewError = '';
    this.runError = '';
    this.conflictMessage = '';
    this.settingsError = '';
    this.settingsNotice = '';
    this.syncMessage = '';
  }

  private clearTransientErrors(): void {
    this.uploadError = '';
    this.retryFile = null;
    this.settingsError = '';
    this.settingsNotice = '';
    this.syncMessage = '';
    this.previewError = '';
    this.runError = '';
    this.conflictMessage = '';
  }

  async uploadFile(candidate: File): Promise<void> {
    if (this.uploading || this.refreshing) return;
    this.uploadError = '';
    this.retryFile = null;
    const localMessage = validateLocalFile(candidate);
    if (localMessage) {
      this.uploadError = localMessage;
      return;
    }
    this.uploading = true;
    try {
      await this.ensureLocalOptions();
      const response = await this.api.upload({
        file: candidate,
        filename: candidate.name,
        delimiter: 'auto',
        hasHeader: true
      });
      this.file = candidate;
      this.clearTransientErrors();
      this.applyUploadResponse(response);
      this.step = transitionImportStep(this.step, 'upload_success');
    } catch (cause) {
      this.uploadError = importErrorMessage(cause, '파일을 올리지 못했습니다.');
      this.retryFile = isRetryableUploadError(cause) ? candidate : null;
    } finally {
      this.uploading = false;
    }
  }

  private async parseLocalShape(
    delimiter: DelimiterChoice,
    header: boolean
  ): Promise<PreviewShape | null> {
    if (!this.file) return null;
    try {
      const text = await this.file.text();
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

  private applyRefreshedShape(shape: PreviewShape): void {
    this.columns = shape.columns;
    this.sampleRows = shape.sampleRows;
    this.rowCount = shape.rowCount;
    this.delimiterChoice = shape.delimiter;
    this.hasHeader = shape.hasHeader;
    this.resetMapping();
    this.settingsNotice = '열 매핑을 확인한 뒤 미리보기를 눌러 주세요.';
  }

  private async applyPreviewShape(response: PreviewResult): Promise<void> {
    let nextColumns = Array.isArray(response.columns) ? response.columns : this.columns;
    let nextSampleRows = Array.isArray(response.sample_rows)
      ? response.sample_rows
      : this.sampleRows;
    if (!Array.isArray(response.columns) || !Array.isArray(response.sample_rows)) {
      const local = await this.parseLocalShape(response.delimiter, response.has_header);
      if (local) {
        nextColumns = local.columns;
        nextSampleRows = local.sampleRows;
      }
    }
    this.applyRefreshedShape({
      columns: nextColumns,
      sampleRows: nextSampleRows,
      rowCount: response.row_count,
      delimiter: response.delimiter,
      hasHeader: response.has_header
    });
  }

  onDelimiterChange(event: Event): void {
    this.delimiterChoice = decodeDelimiterChoice((event.currentTarget as HTMLSelectElement).value);
    void this.refreshFromPreview();
  }

  onHeaderChange(event: Event): void {
    this.hasHeader = (event.currentTarget as HTMLInputElement).checked;
    void this.refreshFromPreview();
  }

  async refreshFromPreview(): Promise<void> {
    if (!this.job || this.refreshing || this.uploading) return;
    const targetJob = this.job;
    this.refreshing = true;
    this.settingsError = '';
    this.settingsNotice = '';
    this.preview = null;
    this.previewError = '';
    this.runError = '';
    this.conflictMessage = '';
    try {
      const response = await this.api.preview(targetJob.id, this.buildOptions());
      await this.applyPreviewShape(response);
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await this.handleVersionConflict(cause);
        return;
      }
      if (isMappingValidationError(cause) && this.file) {
        const local = await this.parseLocalShape(this.delimiterChoice, this.hasHeader);
        if (local) {
          this.applyRefreshedShape(local);
          if (!this.definition || !this.typeSynced || !this.selectedDeck?.synced) return;
          const issues = validateMapping({
            columns: this.columns,
            mapping: this.mapping,
            definition: this.definition,
            typeId: this.selectedTypeId
          });
          if (issues.length > 0) return;
          try {
            const retried = await this.api.preview(targetJob.id, this.buildOptions());
            await this.applyPreviewShape(retried);
          } catch (retryCause) {
            if (isVersionConflict(retryCause)) {
              await this.handleVersionConflict(retryCause);
              return;
            }
            this.settingsError = importErrorMessage(
              retryCause,
              '구분자와 헤더 설정을 다시 적용하지 못했습니다.'
            );
          }
          return;
        }
      }
      this.settingsError = importErrorMessage(
        cause,
        '구분자와 헤더 설정을 다시 적용하지 못했습니다.'
      );
    } finally {
      this.refreshing = false;
    }
  }

  private selectVersionForType(type: LocalImportTypeOption | undefined): void {
    this.selectedVersionId = '';
    this.definition = null;
    if (!type) return;
    const version =
      type.versions.find((item) => item.id === type.currentVersionId) ?? type.versions[0];
    this.selectedVersionId = version?.id ?? '';
    this.definition = version?.definition ?? null;
  }

  onTypeChange(event: Event): void {
    this.selectedTypeId = (event.currentTarget as HTMLSelectElement).value;
    this.selectVersionForType(this.types.find((item) => item.id === this.selectedTypeId));
    this.resetMapping();
    this.clearPreviewState();
  }

  onDeckChange(event: Event): void {
    this.selectedDeckId = (event.currentTarget as HTMLSelectElement).value;
    this.clearPreviewState();
  }

  onDuplicateChange(mode: DuplicateMode): void {
    this.duplicate = mode;
    this.clearPreviewState();
  }

  mappingAt(index: number): ColumnMap {
    return this.mapping[index] ?? { kind: 'ignore' };
  }

  onMappingChange(index: number, value: string): void {
    const next = cloneColumnMaps(this.mapping);
    next[index] = parseMappingValue(value, this.definition);
    this.mapping = next;
    this.clearPreviewState();
  }

  private buildOptions(): ImportOptions {
    return buildImportOptions({
      delimiter: this.delimiterChoice,
      hasHeader: this.hasHeader,
      typeId: this.selectedTypeId,
      versionId: this.selectedVersionId,
      deckId: this.selectedDeckId,
      tags: this.commonTags,
      mapping: this.mapping,
      duplicate: this.duplicate
    });
  }

  async requestPreview(): Promise<void> {
    if (this.previewing || this.refreshing || this.uploading) return;
    if (!this.job || !this.definition || !this.canRequestPreview) return;
    this.previewing = true;
    this.previewError = '';
    this.conflictMessage = '';
    this.settingsError = '';
    this.settingsNotice = '';
    try {
      const response = await this.api.preview(this.job.id, this.buildOptions());
      this.preview = response;
      this.step = transitionImportStep(this.step, 'preview_success');
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await this.handleVersionConflict(cause);
        return;
      }
      this.previewError = importErrorMessage(cause, '미리보기를 만들지 못했습니다.');
    } finally {
      this.previewing = false;
    }
  }

  private async handleVersionConflict(cause: unknown): Promise<void> {
    this.preview = null;
    this.previewError = '';
    this.runError = '';
    this.settingsNotice = '';
    this.result = null;
    this.step = transitionImportStep(this.step, 'conflict');
    this.conflictMessage = IMPORT_ERROR_MESSAGES.versionConflict;
    await this.loadLocalOptions();
    const currentId = conflictCurrentVersionId(cause);
    if (!currentId) return;
    const version = this.selectedType?.versions.find((item) => item.id === currentId);
    if (version) {
      this.selectedVersionId = currentId;
      this.definition = version.definition;
      this.resetMapping();
      this.conflictMessage = IMPORT_ERROR_MESSAGES.versionConflict;
    } else {
      this.conflictMessage = IMPORT_ERROR_MESSAGES.versionConflictSync;
    }
  }

  async runImport(): Promise<void> {
    if (this.running || this.previewing) return;
    if (!this.job || !this.preview || !this.canRun) return;
    this.running = true;
    this.runError = '';
    this.conflictMessage = '';
    try {
      const response = await this.api.run(this.job.id, this.buildOptions());
      this.result = response;
      this.step = transitionImportStep(this.step, 'run_success');
    } catch (cause) {
      if (isVersionConflict(cause)) {
        await this.handleVersionConflict(cause);
        return;
      }
      this.runError = importErrorMessage(cause, '임포트를 실행하지 못했습니다.');
    } finally {
      this.running = false;
    }
  }

  backToFile(): void {
    this.step = transitionImportStep(this.step, 'back_to_file');
    this.clearTransientErrors();
  }

  backToSettings(): void {
    this.step = transitionImportStep(this.step, 'back_to_settings');
    this.preview = null;
    this.previewError = '';
    this.runError = '';
    this.settingsError = '';
    this.settingsNotice = '';
    this.conflictMessage = '';
  }

  private showMessage(message: string): void {
    if (this.notify) this.notify(message);
    else app.toast(message);
  }

  private runSync(): Promise<{ state: string }> {
    return this.requestSync
      ? this.requestSync()
      : getRuntime().engine.request('manual', { counts: true });
  }

  async synchronize(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    this.syncMessage = '';
    try {
      const result = await this.runSync();
      if (result.state === 'idle') {
        await this.loadLocalOptions();
        this.resetMapping();
        this.showMessage(syncStateMessage('idle'));
        return;
      }
      this.syncMessage = syncStateMessage(result.state);
      this.showMessage(this.syncMessage);
    } catch {
      this.syncMessage = syncStateMessage('error');
      this.showMessage(this.syncMessage);
    } finally {
      this.syncing = false;
    }
  }

  async openNotesList(): Promise<void> {
    if (this.navigating) return;
    this.navigating = true;
    try {
      if (this.openNotes) {
        await this.openNotes();
        return;
      }
      await openNotesAfterPull({
        pull: () => this.runSync(),
        navigate: () => this.navigateToNotes(),
        notify: (message) => {
          this.syncMessage = message;
          this.showMessage(message);
        }
      });
    } finally {
      this.navigating = false;
    }
  }

  startOver(): void {
    this.step = transitionImportStep(this.step, 'reset');
    this.file = null;
    this.job = null;
    this.columns = [];
    this.sampleRows = [];
    this.rowCount = 0;
    this.delimiterChoice = 'auto';
    this.hasHeader = true;
    this.mapping = [];
    this.autoMapping = [];
    this.preview = null;
    this.result = null;
    this.uploadError = '';
    this.retryFile = null;
    this.uploading = false;
    this.refreshing = false;
    this.settingsError = '';
    this.settingsNotice = '';
    this.previewing = false;
    this.previewError = '';
    this.running = false;
    this.runError = '';
    this.conflictMessage = '';
    this.syncMessage = '';
    this.syncing = false;
    this.navigating = false;
  }
}
