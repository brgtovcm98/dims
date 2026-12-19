<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { saveNoteLocally } from '../../client/write/actions/note.js';
  import {
    applyNoteVersionLocally,
    planNoteVersionLocally
  } from '../../client/write/actions/version.js';
  import type {
    CardRow,
    DeckRow,
    NoteRow,
    NoteTypeRow,
    SettingsRow
  } from '../../client/db/tables.js';
  import { computeCards, extractSortText } from '../../core/cardgen/index.js';
  import { uuidv7 } from '../../core/ids/uuidv7.js';
  import { isBuiltinNoteTypeId } from '../../core/notetype/builtins.js';
  import type { VersionApplyPlan } from '../../core/notetype/index.js';
  import { checksum } from '../../core/text/normalize.js';
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import {
    definitionOf,
    emptyFields,
    fieldKind,
    insertText,
    isRequiredField,
    mediaReference,
    missingRequiredFields,
    nestedClozeFields,
    normalizeFieldValues,
    parseTagInput,
    tagSuggestions,
    wrapCloze,
    wrapMarkdown,
    type MarkdownFormat
  } from './editor.js';
  import { deckLabel, defaultNoteTypeId, findDuplicateNote } from './model.js';
  import {
    buildPreviewCards,
    cardSummary as summarizeCardSummary,
    cardSummaryDot as summarizeCardSummaryDot,
    type PreviewCard
  } from './note-editor-preview.js';
  import { attachEditorFile } from './media.js';
  import { getNoteScreenStore } from './store.js';
  import { pathnameForResolve } from '../paths.js';
  import { app } from '../state/app.svelte.js';
  import { deleteNoteThroughContract, noteDeleteAvailable } from './delete-contract.js';
  import { loadNoteDeleteInfo, type NoteDeleteInfo } from './note-delete.js';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Tabs from '../components/Tabs.svelte';
  import Icon from '../components/Icon.svelte';
  import NoteEditorMeta from './NoteEditorMeta.svelte';
  import NoteEditorToolbar from './NoteEditorToolbar.svelte';
  import NoteEditorPreview from './NoteEditorPreview.svelte';
  import NoteEditorDialogs from './NoteEditorDialogs.svelte';
  import NoteEditorHeader from './NoteEditorHeader.svelte';
  import NoteEditorFooter from './NoteEditorFooter.svelte';
  import NoteEditorLeftFooter from './NoteEditorLeftFooter.svelte';
  import NoteEditorTags from './NoteEditorTags.svelte';
  import NoteEditorMessages from './NoteEditorMessages.svelte';

  let {
    noteId = null,
    mode = 'page',
    sheet = false,
    onSaved,
    onDeleted,
    onClose,
    onDirtyChange
  }: {
    noteId?: string | null;
    mode?: 'page' | 'panel' | 'study';
    sheet?: boolean;
    onSaved?: (id: string) => void;
    onDeleted?: () => void;
    onClose?: () => void;
    onDirtyChange?: (dirty: boolean) => void;
  } = $props();

  const store = getNoteScreenStore();
  const deleteReady = noteDeleteAvailable();
  const MEDIA_ACCEPT =
    'image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm';

  let loading = $state(true);
  let showSkeleton = $state(false);
  let saving = $state(false);
  let error = $state('');
  let previewError = $state('');
  let notice = $state('');
  let dirty = $state(false);

  let types = $state<NoteTypeRow[]>([]);
  let decks = $state<DeckRow[]>([]);
  let settings = $state<SettingsRow | null>(null);
  let allTags = $state<string[]>([]);
  let original = $state<NoteRow | null>(null);
  let cards = $state<CardRow[]>([]);

  let selectedTypeId = $state('');
  let loadedVersionId = $state('');
  let definition = $state<NoteTypeDefinition | null>(null);
  let fields = $state<Record<string, string>>({});
  let tags = $state<string[]>([]);
  let tagInput = $state('');
  let deckId = $state('');

  let missing = $state<string[]>([]);
  let nested = $state<string[]>([]);
  let noCards = $state(false);
  let duplicate = $state<NoteRow | null>(null);
  let previewCards = $state<PreviewCard[]>([]);
  let activePreview = $state(0);
  let mediaPreview = $state<Record<string, string>>({});
  let confirmOpen = $state(false);
  let deleteInfo = $state<NoteDeleteInfo | null>(null);
  let leaveOpen = $state(false);
  let pendingLeave = $state<{
    href: string;
    type: BeforeNavigate['type'];
    delta?: number;
  } | null>(null);
  let allowLeave = false;
  let mobileTab = $state<'edit' | 'preview'>('edit');
  let activeFieldId = $state('');
  let attachTargetFieldId = $state('');
  let mediaInput = $state<HTMLInputElement>();

  let textareas = $state<Record<string, HTMLTextAreaElement | undefined>>({});
  let fieldMediaUrls: string[] = [];
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let skeletonTimer: number | undefined;
  let previewSeq = 0;
  let studyDialogEl = $state<HTMLElement>();
  let previousFocus: HTMLElement | null = null;

  // D11 apply-new-version dialog state
  let applyOpen = $state(false);
  let applyPlan = $state<VersionApplyPlan | null>(null);
  let applyTargetVersionId = $state('');
  let applyTargetDefinition = $state<NoteTypeDefinition | null>(null);
  let applyFromDefinition = $state<NoteTypeDefinition | null>(null);
  let applyingVersion = $state(false);

  let suggestions = $derived(tagSuggestions(allTags, tagInput));
  let deckPickerOptions = $derived(
    decks.map((deck) => ({ id: deck.id, label: deckLabel(deck), group: deck.group_name }))
  );
  let deckLabelValue = $derived(deckLabel(decks.find((deck) => deck.id === deckId)) ?? '');
  let selectedTypeName = $derived(
    types.find((type) => type.id === selectedTypeId)?.name ?? selectedTypeId
  );
  let cardSummary = $derived(summarizeCardSummary(cards, settings?.timezone ?? 'UTC', Date.now()));
  let cardSummaryDot = $derived(summarizeCardSummaryDot(cards));
  let currentVersion = $derived(
    types.find((type) => type.id === selectedTypeId)?.current_version_id ?? ''
  );
  let showApplyButton = $derived(
    Boolean(
      original &&
      currentVersion &&
      currentVersion !== original.version_id &&
      loadedVersionId === original.version_id &&
      !isBuiltinNoteTypeId(selectedTypeId)
    )
  );
  let saveLabel = $derived(noteId ? '변경 사항 저장' : '노트 저장');
  let isCustomType = $derived(!isBuiltinNoteTypeId(selectedTypeId));
  let showTemplateSelect = $derived(
    Boolean(definition && isCustomType && definition.templates.length > 1)
  );

  $effect(() => {
    onDirtyChange?.(dirty);
  });

  onMount(() => {
    skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    window.addEventListener('beforeunload', onBeforeUnload);
    if (mode === 'study') {
      previousFocus =
        typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    }
    void loadAll();
  });

  onDestroy(() => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    if (mode === 'study') {
      const previous = previousFocus;
      previousFocus = null;
      if (previous && typeof previous.focus === 'function') {
        queueMicrotask(() => {
          if (typeof document === 'undefined' || document.contains(previous)) previous.focus();
        });
      }
    }
    previewSeq += 1;
    if (skeletonTimer) window.clearTimeout(skeletonTimer);
    if (previewTimer) clearTimeout(previewTimer);
    revokeFieldMediaUrls();
  });

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (dirty) event.preventDefault();
  }

  // H P05: guard internal navigation (links, browser back/forward) while dirty;
  // full document unload stays on beforeunload above.
  beforeNavigate((navigation) => {
    if (allowLeave) {
      allowLeave = false;
      return;
    }
    if (!dirty) return;
    if (navigation.willUnload || navigation.type === 'leave') return;
    navigation.cancel();
    const target = navigation.to?.url;
    pendingLeave = {
      href: target ? `${target.pathname}${target.search}${target.hash}` : '',
      type: navigation.type,
      ...(navigation.type === 'popstate' ? { delta: navigation.delta } : {})
    };
    leaveOpen = true;
  });

  function focusableStudyElements(): HTMLElement[] {
    if (!studyDialogEl) return [];
    return [
      ...studyDialogEl.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )
    ].filter(
      (element) =>
        !(element as HTMLButtonElement).disabled &&
        element.getAttribute('aria-hidden') !== 'true' &&
        element.getAttribute('tabindex') !== '-1' &&
        !element.closest('[inert]')
    );
  }

  function handleStudyKeydown(event: KeyboardEvent): void {
    if (mode !== 'study') return;
    if (leaveOpen || confirmOpen || applyOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const list = focusableStudyElements();
    if (list.length === 0) {
      event.preventDefault();
      studyDialogEl?.focus();
      return;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const first = list[0];
    const last = list[list.length - 1];
    if (!studyDialogEl || !active || !studyDialogEl.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function loadAll() {
    loading = true;
    error = '';
    try {
      const [typeRows, deckRows, settingsRow, tagRows] = await Promise.all([
        store.db.note_type.toArray(),
        store.db.deck.filter((row) => row.deleted_at === null).toArray(),
        store.db.settings.get('singleton'),
        store.db.note_tag.filter((row) => row.deleted_at === null).toArray()
      ]);
      types = typeRows;
      decks = deckRows;
      settings = settingsRow ?? null;
      allTags = [...new Set(tagRows.map((row) => row.tag))].sort();

      if (noteId) {
        const row = await store.db.note.get(noteId);
        if (!row || row.deleted_at !== null) {
          error = '노트를 찾을 수 없습니다.';
          return;
        }
        original = row;
        selectedTypeId = row.notetype;
        deckId = row.deck_id;
        await loadVersion(row.version_id);
        fields = normalizeFieldValues(
          definition ??
            ({ fields: [], templates: [], sort_field_id: '', css: '' } as NoteTypeDefinition),
          row.fields
        );
        tags = tagRows.filter((tag) => tag.note_id === row.id).map((tag) => tag.tag);
        cards = await store.db.card
          .where('note_id')
          .equals(row.id)
          .filter((card) => card.deleted_at === null)
          .toArray();
      } else {
        const defaultId = defaultNoteTypeId(types);
        const first = types.find((type) => type.id === defaultId);
        selectedTypeId = first?.id ?? '';
        deckId = decks[0]?.id ?? '';
        if (first) await loadVersion(first.current_version_id);
        fields = definition ? emptyFields(definition) : {};
      }

      activeFieldId = firstMarkdownFieldId();
      await refreshPreview();
      await refreshFieldMedia();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '노트를 불러오지 못했습니다.';
    } finally {
      loading = false;
      if (mode === 'study') {
        void tick().then(() => {
          const initial =
            studyDialogEl?.querySelector<HTMLElement>(
              'textarea, input:not([type="file"]), select'
            ) ?? studyDialogEl?.querySelector<HTMLElement>('button');
          initial?.focus();
        });
      }
    }
  }

  function firstMarkdownFieldId(): string {
    const def = definition;
    if (!def) return '';
    return (
      def.fields.find((field) => fieldKind(def, field.id) === 'markdown')?.id ??
      def.fields[0]?.id ??
      ''
    );
  }

  function activeMarkdownFieldId(): string {
    const def = definition;
    if (!def) return '';
    if (activeFieldId && fieldKind(def, activeFieldId) === 'markdown') return activeFieldId;
    return def.fields.find((field) => fieldKind(def, field.id) === 'markdown')?.id ?? '';
  }

  async function loadVersion(versionId: string) {
    const row = await store.db.note_type_version.get(versionId);
    if (!row) {
      error = `노트 유형 버전을 찾을 수 없습니다: ${versionId}`;
      definition = null;
      loadedVersionId = '';
      return;
    }
    loadedVersionId = row.id;
    definition = definitionOf(row.definition);
  }

  async function onTypeChange(event: Event) {
    const id = (event.currentTarget as HTMLSelectElement).value;
    selectedTypeId = id;
    const type = types.find((row) => row.id === id);
    fields = {};
    definition = null;
    loadedVersionId = '';
    if (type) await loadVersion(type.current_version_id);
    fields = definition ? emptyFields(definition) : {};
    activeFieldId = firstMarkdownFieldId();
    dirty = false;
    await refreshPreview();
    await refreshFieldMedia();
  }

  function setField(fieldId: string, value: string) {
    fields = { ...fields, [fieldId]: value };
    dirty = true;
    schedulePreview();
  }

  function schedulePreview() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      void refreshPreview();
      void refreshFieldMedia();
    }, 150);
  }

  function insertInto(fieldId: string, insertion: string) {
    const current = fields[fieldId] ?? '';
    const element = textareas[fieldId];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const result = insertText(current, start, end, insertion);
    setField(fieldId, result.value);
    void tick().then(() => {
      element?.focus();
      element?.setSelectionRange(result.caret, result.caret);
    });
  }

  function insertCloze(fieldId: string) {
    const current = fields[fieldId] ?? '';
    const element = textareas[fieldId];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const result = wrapCloze(current, start, end);
    setField(fieldId, result.value);
    void tick().then(() => {
      element?.focus();
      element?.setSelectionRange(result.caret, result.caret);
    });
  }

  function insertMarkdownFormat(format: MarkdownFormat) {
    const fieldId = activeMarkdownFieldId();
    if (!fieldId) return;
    const current = fields[fieldId] ?? '';
    const element = textareas[fieldId];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const result = wrapMarkdown(current, start, end, format);
    setField(fieldId, result.value);
    void tick().then(() => {
      element?.focus();
      element?.setSelectionRange(result.caret, result.caret);
    });
  }

  function openMediaPicker(kind?: 'image' | 'audio', fieldId?: string) {
    const def = definition;
    if (!def) return;
    if (fieldId) {
      attachTargetFieldId = fieldId;
    } else if (kind) {
      const mediaField = def.fields.find((field) => fieldKind(def, field.id) === kind);
      attachTargetFieldId = mediaField?.id ?? activeMarkdownFieldId();
    } else {
      attachTargetFieldId = '';
    }
    mediaInput?.click();
  }

  async function onMediaFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    error = '';
    try {
      const attached = await attachEditorFile(store, file);
      let fieldId = attachTargetFieldId;
      const def = definition;
      if (!fieldId && def) {
        fieldId =
          def.fields.find((field) => fieldKind(def, field.id) === attached.kind)?.id ??
          activeMarkdownFieldId();
      }
      attachTargetFieldId = '';
      if (!fieldId) return;
      insertInto(fieldId, mediaReference(attached.kind, attached.sha256));
      notice = '미디어를 첨부했습니다. 동기화할 때 업로드됩니다.';
      await refreshFieldMedia();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '첨부에 실패했습니다.';
    }
  }

  function addTag(raw = tagInput) {
    const parsed = parseTagInput(raw);
    if (parsed.length === 0) return;
    tags = [...new Set([...tags, ...parsed])];
    tagInput = '';
    dirty = true;
    schedulePreview();
  }

  function removeTag(tag: string) {
    tags = tags.filter((value) => value !== tag);
    dirty = true;
    schedulePreview();
  }

  function onTagKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTag();
    }
  }

  function mediaSha(kind: 'image' | 'audio', value: string): string | null {
    const pattern =
      kind === 'image' ? /!\[[^\]]*\]\(\/media\/([0-9a-f]{64})\)/ : /\[sound:([0-9a-f]{64})\]/;
    return pattern.exec(value)?.[1] ?? null;
  }

  async function refreshFieldMedia() {
    revokeFieldMediaUrls();
    if (!definition) {
      mediaPreview = {};
      return;
    }
    const next: Record<string, string> = {};
    for (const field of definition.fields) {
      if (field.kind !== 'image' && field.kind !== 'audio') continue;
      const sha = mediaSha(field.kind, fields[field.id] ?? '');
      if (!sha) continue;
      const cached = await store.db.media_cache.get(sha);
      if (!cached) continue;
      const url = URL.createObjectURL(cached.blob);
      fieldMediaUrls.push(url);
      next[field.id] = url;
    }
    mediaPreview = next;
  }

  function revokeFieldMediaUrls() {
    for (const url of fieldMediaUrls) URL.revokeObjectURL(url);
    fieldMediaUrls = [];
  }

  function stepPreview(delta: number) {
    if (previewCards.length === 0) return;
    activePreview = (activePreview + delta + previewCards.length) % previewCards.length;
  }

  function selectPreview(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= previewCards.length) return;
    activePreview = index;
  }

  async function refreshPreview() {
    const seq = ++previewSeq;
    const snapshotDefinition = definition;
    const snapshotVersionId = loadedVersionId;
    const snapshotTypeId = selectedTypeId;
    const snapshotFields = { ...fields };
    const snapshotTags = [...tags];
    const snapshotDeckLabel = deckLabelValue;
    const originalId = original?.id ?? null;
    const draftId = originalId ?? 'draft-note';

    if (!snapshotDefinition || !snapshotVersionId) {
      previewCards = [];
      missing = [];
      nested = [];
      noCards = false;
      duplicate = null;
      previewError = '';
      return;
    }

    try {
      const nextMissing = missingRequiredFields(snapshotTypeId, snapshotDefinition, snapshotFields);
      const nextNested = nestedClozeFields(snapshotDefinition, snapshotFields);
      const computed = await computeCards(
        { id: draftId, notetype: snapshotTypeId, fields: snapshotFields },
        { id: snapshotVersionId, typeId: snapshotTypeId, definition: snapshotDefinition }
      );
      if (seq !== previewSeq) return;

      const sortText = extractSortText(
        { id: draftId, notetype: snapshotTypeId, fields: snapshotFields },
        { id: snapshotVersionId, typeId: snapshotTypeId, definition: snapshotDefinition }
      );
      const value = await checksum(sortText);
      if (seq !== previewSeq) return;

      const sameType = await store.db.note
        .filter((row) => row.notetype === snapshotTypeId)
        .toArray();
      if (seq !== previewSeq) return;
      const foundDuplicate =
        findDuplicateNote(sameType, snapshotTypeId, value, originalId ?? draftId) ?? null;

      const next = buildPreviewCards({
        computed,
        typeId: snapshotTypeId,
        definition: snapshotDefinition,
        fields: snapshotFields,
        deckLabel: snapshotDeckLabel,
        tags: snapshotTags
      });
      if (seq !== previewSeq) return;
      missing = nextMissing;
      nested = nextNested;
      noCards = computed.length === 0;
      duplicate = foundDuplicate;
      activePreview = Math.min(activePreview, Math.max(next.length - 1, 0));
      previewCards = next;
      previewError = '';
    } catch (cause) {
      if (seq !== previewSeq) return;
      previewError = cause instanceof Error ? cause.message : '카드 미리보기를 만들지 못했습니다.';
    }
  }

  async function startVersionApply() {
    if (!original || !currentVersion) return;
    error = '';
    try {
      const targetRow = await store.db.note_type_version.get(currentVersion);
      if (!targetRow) {
        error = `새 버전 정의를 찾을 수 없습니다: ${currentVersion}`;
        return;
      }
      const targetDefinition = definitionOf(targetRow.definition);
      if (!targetDefinition) {
        error = '새 버전 정의를 읽지 못했습니다.';
        return;
      }
      const { plan } = await planNoteVersionLocally(store, {
        noteId: original.id,
        toVersionId: currentVersion,
        fields
      });
      applyTargetVersionId = currentVersion;
      applyTargetDefinition = targetDefinition;
      applyFromDefinition = definition;
      applyPlan = plan;
      applyOpen = true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '새 버전 미리보기를 만들지 못했습니다.';
    }
  }

  async function confirmApplyDialog() {
    const plan = applyPlan;
    const targetDefinition = applyTargetDefinition;
    const targetVersionId = applyTargetVersionId;
    if (!plan || !targetDefinition || !original) return;

    if (plan.missingRequired.length > 0) {
      // D11: missing required values are filled in the editor, then saved.
      applyOpen = false;
      applyPlan = null;
      loadedVersionId = targetVersionId;
      definition = targetDefinition;
      fields = { ...plan.fields };
      dirty = true;
      error = '';
      notice = '새 버전 필드를 불러왔습니다. 필수 필드를 입력한 뒤 저장하세요.';
      await refreshPreview();
      await refreshFieldMedia();
      return;
    }

    await applyVersionNow(targetVersionId, fields, targetDefinition);
  }

  async function applyVersionNow(
    targetVersionId: string,
    editedFields: Record<string, string>,
    targetDefinition: NoteTypeDefinition
  ) {
    if (!original) return;
    applyingVersion = true;
    saving = true;
    error = '';
    try {
      const result = await applyNoteVersionLocally(store, {
        noteId: original.id,
        toVersionId: targetVersionId,
        fields: editedFields,
        deckId,
        tags
      });
      original = result.note;
      loadedVersionId = targetVersionId;
      definition = targetDefinition;
      fields = normalizeFieldValues(targetDefinition, result.note.fields);
      dirty = false;
      notice = '새 버전을 적용했습니다. 값과 카드 학습 상태가 유지됩니다.';
      cards = await store.db.card
        .where('note_id')
        .equals(original.id)
        .filter((card) => card.deleted_at === null)
        .toArray();
      onSaved?.(original.id);
      applyOpen = false;
      applyPlan = null;
      await refreshPreview();
      await refreshFieldMedia();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '새 버전을 적용하지 못했습니다.';
    } finally {
      applyingVersion = false;
      saving = false;
    }
  }

  async function save() {
    if (!definition || !loadedVersionId || !deckId) {
      error = '노트 유형과 덱을 먼저 선택하세요.';
      return;
    }
    if (mode === 'study') await refreshPreview();

    if (original && loadedVersionId !== original.version_id) {
      // D11: the editor was switched to the newer definition; confirm apply
      // from the fresh plan (not the debounced preview state).
      try {
        const { plan } = await planNoteVersionLocally(store, {
          noteId: original.id,
          toVersionId: loadedVersionId,
          fields
        });
        if (plan.missingRequired.length > 0) {
          const names = plan.missingRequired
            .map(
              (fieldId) => definition?.fields.find((field) => field.id === fieldId)?.name ?? fieldId
            )
            .join(', ');
          error = `필수 필드를 입력하세요: ${names}`;
          return;
        }
        if (plan.cards.create.length + plan.cards.revive.length + plan.cards.keep.length === 0) {
          error = '이 내용으로는 카드가 0장이라 저장할 수 없습니다.';
          return;
        }
        applyTargetVersionId = loadedVersionId;
        applyTargetDefinition = definition;
        applyFromDefinition = definition;
        applyPlan = plan;
        applyOpen = true;
      } catch (cause) {
        error = cause instanceof Error ? cause.message : '새 버전 미리보기를 만들지 못했습니다.';
      }
      return;
    }

    if (missing.length > 0) {
      const names = missing
        .map((fieldId) => definition?.fields.find((field) => field.id === fieldId)?.name ?? fieldId)
        .join(', ');
      error = `필수 필드를 입력하세요: ${names}`;
      return;
    }
    if (noCards) {
      error = '이 내용으로는 카드가 0장이라 저장할 수 없습니다.';
      return;
    }

    saving = true;
    error = '';
    try {
      const id = original?.id ?? uuidv7(Date.now());
      await saveNoteLocally(store, {
        id,
        deckId,
        notetype: selectedTypeId,
        versionId: loadedVersionId,
        fields,
        tags,
        status: original?.status ?? 'active',
        source: original?.source ?? 'ui',
        sourceRef: original?.source_ref ?? null
      });
      dirty = false;
      if (mode === 'study') {
        saving = false;
        onSaved?.(id);
        onClose?.();
        return;
      }
      notice = noteId ? '저장했습니다.' : '저장했습니다. 다음 노트를 입력하세요.';
      onSaved?.(id);

      if (noteId) {
        original = (await store.db.note.get(id)) ?? original;
        cards = await store.db.card
          .where('note_id')
          .equals(id)
          .filter((card) => card.deleted_at === null)
          .toArray();
      } else {
        fields = emptyFields(definition);
      }
      await refreshPreview();
      await refreshFieldMedia();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '저장하지 못했습니다.';
    } finally {
      saving = false;
    }
  }

  async function openDeleteConfirm() {
    if (!original || confirmOpen) return;
    const note = original;
    const info = await loadNoteDeleteInfo(store.db, note);
    if (original?.id !== note.id) return;
    deleteInfo = info;
    confirmOpen = true;
  }

  function cancelDeleteConfirm() {
    confirmOpen = false;
    deleteInfo = null;
  }

  async function deleteNote() {
    confirmOpen = false;
    deleteInfo = null;
    if (!original) return;
    saving = true;
    error = '';
    try {
      await deleteNoteThroughContract(store, original.id);
      dirty = false;
      onDeleted?.();
      if (!onDeleted) await goto(resolve('/(local)/notes'));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '삭제하지 못했습니다.';
    } finally {
      saving = false;
    }
  }

  function close() {
    if (onClose) onClose();
    else void goto(resolve('/(local)/notes'));
  }

  function requestClose() {
    if (dirty) {
      pendingLeave = null;
      leaveOpen = true;
      return;
    }
    close();
  }

  function confirmLeave() {
    const pending = pendingLeave;
    pendingLeave = null;
    leaveOpen = false;
    allowLeave = true;
    if (!pending) {
      close();
      return;
    }
    if (pending.type === 'popstate' && pending.delta !== undefined) {
      window.history.go(pending.delta);
      return;
    }
    if (pending.href) {
      // Internal target captured before navigation; resolve() takes it as a pathname.
      void goto(resolve(pathnameForResolve(pending.href) as '')).catch(() => {
        allowLeave = false;
      });
      return;
    }
    allowLeave = false;
  }

  function cancelLeave() {
    pendingLeave = null;
    leaveOpen = false;
  }

  function onFullscreenClick(event: MouseEvent) {
    if (!noteId || !dirty) return;
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    pendingLeave = {
      href: resolve('/(local)/notes/[id]', { id: noteId }),
      type: 'goto'
    };
    leaveOpen = true;
  }
</script>

{#if mode === 'study'}
  <div class="study-backdrop" aria-hidden="true"></div>
{/if}
<svelte:window onkeydown={handleStudyKeydown} />

<section
  class="editor"
  class:panel={mode === 'panel'}
  class:study={mode === 'study'}
  class:sheet={mode === 'study' && sheet}
  class:mobile-preview={mobileTab === 'preview'}
  class:panel-preview={mode === 'panel' && mobileTab === 'preview'}
  class:study-preview={mode === 'study' && mobileTab === 'preview'}
  role={mode === 'study' ? 'dialog' : undefined}
  aria-modal={mode === 'study' ? 'true' : undefined}
  aria-labelledby={mode === 'study' ? 'study-editor-title' : undefined}
  bind:this={studyDialogEl}
>
  <NoteEditorHeader
    {mode}
    {sheet}
    {noteId}
    {dirty}
    {saving}
    {saveLabel}
    {mobileTab}
    onRequestClose={requestClose}
    onSave={save}
    {onFullscreenClick}
    onTabChange={(tab) => (mobileTab = tab)}
  />

  {#if loading}
    {#if showSkeleton}
      <div class="editor-loading-skeleton" aria-hidden="true">
        <div class="skeleton skeleton-field"></div>
        <div class="skeleton skeleton-field"></div>
        <div class="skeleton skeleton-preview"></div>
      </div>
    {/if}
  {:else if error && !definition}
    <AlertBanner tone="alert">{error}</AlertBanner>
  {:else}
    {#if mode === 'study' && sheet}
      <div class="study-mobile-tabs">
        <Tabs
          variant="segmented"
          full
          ariaLabel="편집/미리보기 전환"
          items={[
            { id: 'edit', label: '편집' },
            { id: 'preview', label: '미리보기' }
          ]}
          value={mobileTab}
          onchange={(id) => (mobileTab = id as 'edit' | 'preview')}
        />
      </div>
    {/if}
    {#if mode === 'study' && definition}
      <div class="study-info-row">
        <span>유형: {selectedTypeName} (고정)</span>
        <span>덱: {deckLabelValue}</span>
      </div>
    {/if}

    {#if mode !== 'panel' && mode !== 'study'}
      <div class="mobile-tabs">
        <Tabs
          variant="segmented"
          full
          ariaLabel="편집/미리보기 전환"
          items={[
            { id: 'edit', label: '편집' },
            { id: 'preview', label: '미리보기' }
          ]}
          value={mobileTab}
          onchange={(id) => (mobileTab = id as 'edit' | 'preview')}
        />
      </div>
    {/if}

    <div class="editor-body">
      <div class="editor-pane" inert={mode === 'study' && mobileTab === 'preview'}>
        {#if mode !== 'study'}
          <NoteEditorMeta
            {mode}
            {noteId}
            {types}
            {selectedTypeId}
            bind:deckId
            {deckPickerOptions}
            {onTypeChange}
            onDeckDirty={() => (dirty = true)}
          />
        {/if}

        {#if definition}
          <div class="field-box">
            {#if mode !== 'study'}
              <NoteEditorToolbar
                {selectedTypeId}
                onInsertMarkdown={insertMarkdownFormat}
                onOpenMedia={openMediaPicker}
                onInsertCloze={() => insertCloze(activeMarkdownFieldId())}
              />
            {/if}

            <div class="fields">
              {#each definition.fields as field (field.id)}
                {@const kind = fieldKind(definition, field.id)}
                {@const required = isRequiredField(selectedTypeId, field)}
                {@const compact = isCustomType}
                {#if kind === 'image' || kind === 'audio'}
                  <div class="field media-field" class:compact class:block={!compact}>
                    <label class="field-label" for={`field-${field.id}`}>
                      <span>{field.name}</span>
                      {#if required}<span class="required-mark" aria-label="필수">*</span>{/if}
                      {#if !required}<span class="optional">선택</span>{/if}
                    </label>
                    <div class="media-cell">
                      <input
                        id={`field-${field.id}`}
                        class="media-value"
                        value={fields[field.id] ?? ''}
                        readonly
                        tabindex="-1"
                      />
                      <button
                        type="button"
                        class="attach-button"
                        onclick={() => openMediaPicker(kind, field.id)}
                      >
                        <Icon name={kind === 'image' ? 'image' : 'audio'} />
                        {kind === 'image' ? '이미지 첨부' : '오디오 첨부'}
                      </button>
                      {#if mediaPreview[field.id]}
                        {#if kind === 'image'}
                          <img
                            class="media-preview"
                            src={mediaPreview[field.id]}
                            alt={`${field.name} 미리보기`}
                          />
                        {:else}
                          <audio class="media-preview" controls src={mediaPreview[field.id]}
                          ></audio>
                        {/if}
                      {/if}
                    </div>
                  </div>
                {:else}
                  <div class="field" class:compact class:block={!compact}>
                    <label class="field-label" for={`field-${field.id}`}>
                      <span>{field.name}</span>
                      {#if required}<span class="required-mark" aria-label="필수">*</span>{/if}
                      {#if !required && !compact}<span class="optional">선택</span>{/if}
                    </label>
                    <textarea
                      id={`field-${field.id}`}
                      bind:this={textareas[field.id]}
                      value={fields[field.id] ?? ''}
                      rows={compact ? 1 : field.id === 'memo' ? 2 : 3}
                      onfocus={() => (activeFieldId = field.id)}
                      oninput={(event) => setField(field.id, event.currentTarget.value)}></textarea>
                  </div>
                {/if}
              {/each}
            </div>

            <input
              bind:this={mediaInput}
              class="media-file-input"
              type="file"
              accept={MEDIA_ACCEPT}
              tabindex="-1"
              aria-label="미디어 파일 선택"
              onchange={onMediaFile}
            />
          </div>

          <NoteEditorTags
            {mode}
            {tags}
            bind:tagInput
            {suggestions}
            cardsCount={cards.length}
            {cardSummary}
            {saving}
            isNew={!original}
            onRemoveTag={removeTag}
            {onTagKeydown}
            onOpenMediaPicker={() => openMediaPicker()}
          />

          <NoteEditorMessages
            {mode}
            {definition}
            {missing}
            {nested}
            {noCards}
            {duplicate}
            {previewError}
            {error}
            {notice}
          />

          {#if mode !== 'study'}
            <NoteEditorLeftFooter
              {mode}
              {original}
              {deleteReady}
              {saving}
              {cards}
              {cardSummaryDot}
              {cardSummary}
              {showApplyButton}
              {currentVersion}
              {loadedVersionId}
              onDeleteClick={() => void openDeleteConfirm()}
              onStartVersionApply={startVersionApply}
            />
          {/if}
        {/if}
      </div>

      {#if definition}
        <section
          class="preview-pane"
          aria-label="카드 미리보기"
          inert={mode === 'study' && mobileTab !== 'preview'}
        >
          <NoteEditorPreview
            {mode}
            {previewCards}
            {activePreview}
            {cards}
            {original}
            {settings}
            {isCustomType}
            {showTemplateSelect}
            db={store.db}
            online={app.online}
            onStepPreview={stepPreview}
            onSelectPreview={selectPreview}
          />
        </section>
      {/if}
    </div>

    <NoteEditorFooter
      {mode}
      {sheet}
      {saving}
      {saveLabel}
      onRequestClose={requestClose}
      onSave={save}
    />
  {/if}
</section>

<NoteEditorDialogs
  {confirmOpen}
  {deleteInfo}
  onConfirmDelete={deleteNote}
  onCancelDelete={cancelDeleteConfirm}
  {leaveOpen}
  onConfirmLeave={confirmLeave}
  onCancelLeave={cancelLeave}
  {applyOpen}
  {applyPlan}
  {definition}
  {applyTargetDefinition}
  {applyFromDefinition}
  {applyingVersion}
  {saving}
  {error}
  onConfirmApply={confirmApplyDialog}
  onCancelApply={() => {
    applyOpen = false;
    applyPlan = null;
  }}
/>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-3);
    min-width: 0;
    max-width: 100%;
    padding: 42px var(--dims-page-pad-x) var(--dims-space-4);
    width: 100%;
    margin: 0 auto;
    color: var(--dims-body);
  }

  .editor:not(.panel) {
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
  }

  .editor.panel {
    padding: 28px var(--dims-space-4) 0;
    gap: var(--dims-space-2);
    min-height: 100%;
  }

  .editor.panel .editor-body {
    flex: 1 1 auto;
    gap: var(--dims-space-3);
  }

  .editor.panel.panel-preview .editor-pane {
    display: none;
  }

  .editor.panel:not(.panel-preview) .preview-pane {
    display: none;
  }

  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .mobile-tabs {
    display: none;
  }

  .editor-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-4);
    min-width: 0;
    max-width: 100%;
  }

  .editor-pane {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  input,
  textarea {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
  }

  input {
    min-height: var(--dims-field-h);
    padding: 0 var(--dims-field-pad-x);
  }

  .field-box {
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-field-box-radius);
    background: var(--dims-paper);
    min-width: 0;
    max-width: 100%;
  }

  .fields {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .field {
    display: grid;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    padding: 10px 18px 12px;
  }

  .field + .field {
    margin-top: 0;
    border-top: 1px solid var(--dims-line);
  }

  .field.block {
    grid-template-columns: minmax(0, 1fr);
  }

  .field.compact {
    grid-template-columns: 107px minmax(0, 1fr);
    align-items: center;
    gap: 0;
    min-height: 50px;
    padding: 0 18px;
  }

  .field-label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
  }

  .field.block .field-label {
    font-size: var(--dims-text-14);
  }

  .required-mark {
    color: var(--dims-danger);
    font-weight: 700;
  }

  .optional {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 400;
  }

  textarea {
    border: 0;
    border-radius: 0;
    background: transparent;
    padding: 8px 0;
    resize: vertical;
    line-height: var(--dims-leading-normal);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    color: var(--dims-ink);
  }

  .field.block textarea {
    min-height: 0;
  }

  .field.compact textarea {
    min-height: 0;
    padding: 8px 0;
    resize: vertical;
    line-height: var(--dims-leading-normal);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
  }

  .field:focus-within {
    background: var(--dims-tint);
  }

  .field textarea:focus-visible {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: 2px;
  }

  .media-cell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .field.block .media-cell {
    padding-top: 4px;
  }

  .media-value {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    border: 0;
    white-space: nowrap;
  }

  .attach-button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--dims-button-h);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
    cursor: pointer;
  }

  .attach-button:hover {
    text-decoration: underline;
  }

  .attach-button :global(svg) {
    color: var(--dims-ink-muted);
  }

  .media-preview {
    max-width: 100%;
    max-height: 120px;
    border-radius: var(--dims-radius-sm);
  }

  .media-file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    border: 0;
    white-space: nowrap;
  }

  .preview-pane {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  .editor-loading-skeleton {
    display: grid;
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
  }

  .skeleton-field {
    height: var(--dims-field-h);
    border-radius: var(--dims-radius);
  }

  .skeleton-preview {
    height: 180px;
    border-radius: var(--dims-radius-lg);
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .editor:not(.panel) .editor-body {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (min-width: 1024px) {
    .editor:not(.panel) .editor-body {
      grid-template-columns: minmax(0, 508fr) minmax(0, 396fr);
      align-items: start;
    }
  }

  @media (max-width: 767px) {
    .editor:not(.panel) {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }
    .mobile-tabs {
      display: block;
    }

    .editor.mobile-preview .editor-pane {
      display: none;
    }

    .editor:not(.mobile-preview) .preview-pane {
      display: none;
    }

    .editor-body {
      gap: var(--dims-space-2);
    }

    input {
      min-height: var(--dims-field-compact-h);
      padding: 0 var(--dims-space-1);
      font-size: var(--dims-text-14);
      font-weight: var(--dims-font-weight-medium);
      line-height: var(--dims-leading-normal);
    }

    .field {
      padding: 12px 14px;
    }

    .field.compact {
      grid-template-columns: 84px minmax(0, 1fr);
      min-height: 44px;
      padding: 0 14px;
    }

    .field-label {
      font-size: var(--dims-text-xs);
    }

    .field.block textarea {
      min-height: 64px;
      font-size: var(--dims-text-14);
      font-weight: var(--dims-font-weight-medium);
    }

    .field.compact textarea {
      min-height: 48px;
      padding: 12px 0;
      line-height: var(--dims-leading-normal);
      font-size: var(--dims-text-14);
      font-weight: var(--dims-font-weight-medium);
    }
  }

  :global(html[data-device='phone']) .editor:not(.panel) {
    padding: var(--dims-space-2);
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
    gap: var(--dims-space-2);
  }
  :global(html[data-device='phone']) .mobile-tabs {
    display: block;
  }

  :global(html[data-device='phone']) .editor.mobile-preview .editor-pane {
    display: none;
  }

  :global(html[data-device='phone']) .editor:not(.mobile-preview) .preview-pane {
    display: none;
  }

  :global(html[data-device='phone']) .editor-body {
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) input {
    min-height: var(--dims-field-compact-h);
    padding: 0 var(--dims-space-1);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
  }

  :global(html[data-device='phone']) .field {
    padding: 12px 14px;
  }

  :global(html[data-device='phone']) .field.compact {
    grid-template-columns: 84px minmax(0, 1fr);
    min-height: 44px;
    padding: 0 14px;
  }

  :global(html[data-device='phone']) .field-label {
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .field.block textarea {
    min-height: 64px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
  }

  :global(html[data-device='phone']) .field.compact textarea {
    min-height: 48px;
    padding: 12px 0;
    line-height: var(--dims-leading-normal);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
  }

  .study-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: var(--dims-scrim);
  }

  .editor.study {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 61;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    width: min(440px, 100vw);
    max-width: 100%;
    min-width: 0;
    min-height: 0;
    margin: 0;
    padding: var(--dims-space-3) var(--dims-space-3) 0;
    overflow-y: auto;
    border-left: 1px solid var(--dims-line);
    border-radius: 0;
    background: var(--dims-paper);
    color: var(--dims-body);
    box-shadow: var(--dims-shadow-panel);
  }

  .study-info-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
    min-height: 38px;
    padding: 0 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .study-info-row span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .study-info-row span:last-child {
    text-align: right;
  }

  .editor.study .editor-body {
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 auto;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .editor.study .editor-pane {
    gap: var(--dims-space-2);
  }

  .editor.study .field-box {
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  .editor.study .fields {
    gap: 14px;
  }

  .editor.study .field {
    gap: 6px;
    padding: 0;
    border: 0;
    background: transparent;
  }

  .editor.study .field + .field {
    border-top: 0;
  }

  .editor.study .field:focus-within {
    background: transparent;
  }

  .editor.study .field.compact {
    grid-template-columns: 96px minmax(0, 1fr);
    align-items: start;
    min-height: 0;
    padding: 0;
    gap: var(--dims-space-1);
  }

  .editor.study .field-label {
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .editor.study textarea {
    min-height: 46px;
    padding: 12px;
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
    resize: vertical;
  }

  .editor.study .field.block textarea {
    min-height: 46px;
  }

  .editor.study .field.compact textarea {
    min-height: 44px;
    padding: 12px;
  }

  .editor.study.study-preview .editor-pane {
    display: none;
  }

  .editor.study:not(.study-preview) .preview-pane {
    display: none;
  }

  .editor.study.sheet {
    left: 0;
    right: 0;
    width: 100%;
    max-width: 100%;
    gap: 0;
    padding: 0;
    border-left: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .study-mobile-tabs {
    margin: 12px var(--dims-space-2) 0;
  }

  .editor.study.sheet .study-info-row {
    margin: 12px var(--dims-space-2) 0;
  }

  .editor.study.sheet .editor-body {
    flex: 0 0 auto;
    padding: var(--dims-space-2);
  }

  .editor.study.sheet .preview-pane {
    padding: 0;
  }

  @media (max-width: 767px) {
    .editor .field-box,
    .editor.study .field-box {
      border: 0;
      border-radius: 0;
      background: transparent;
    }

    .editor:not(.study) .fields {
      gap: 12px;
    }

    .editor.study .fields {
      gap: 14px;
    }

    .editor .field,
    .editor .field.compact,
    .editor.study .field,
    .editor.study .field.compact {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
      min-height: 0;
      padding: 0;
      border-top: 0;
      background: transparent;
    }

    .editor .field + .field,
    .editor.study .field + .field {
      border-top: 0;
    }

    .editor .field:focus-within,
    .editor.study .field:focus-within {
      background: transparent;
    }

    .editor .field-label,
    .editor.study .field-label {
      align-items: center;
      color: var(--dims-ink);
      font-size: var(--dims-text-xs);
      font-weight: 700;
      line-height: 1.45;
    }

    .editor textarea,
    .editor .field.block textarea,
    .editor .field.compact textarea,
    .editor.study textarea,
    .editor.study .field.block textarea,
    .editor.study .field.compact textarea {
      min-height: 0;
      padding: 10px 12px;
      border: 1px solid var(--dims-border-control);
      border-radius: var(--dims-field-box-radius);
      background: var(--dims-paper);
      color: var(--dims-ink);
      font-size: var(--dims-text-14);
      font-weight: var(--dims-font-weight-medium);
      line-height: var(--dims-leading-normal);
      resize: vertical;
    }

    .editor .media-cell,
    .editor.study .media-cell {
      align-items: center;
      min-height: 46px;
      padding: 6px 12px;
      border: 1px solid var(--dims-border-control);
      border-radius: var(--dims-field-box-radius);
      background: var(--dims-paper);
    }

    .editor .field.block .media-cell,
    .editor.study .field.block .media-cell {
      padding-top: 6px;
    }

    .editor .attach-button {
      min-height: 32px;
    }
  }

  :global(html[data-device='phone']) .editor .field-box,
  :global(html[data-device='phone']) .editor.study .field-box {
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  :global(html[data-device='phone']) .editor:not(.study) .fields {
    gap: 12px;
  }

  :global(html[data-device='phone']) .editor.study .fields {
    gap: 14px;
  }

  :global(html[data-device='phone']) .editor .field,
  :global(html[data-device='phone']) .editor .field.compact,
  :global(html[data-device='phone']) .editor.study .field,
  :global(html[data-device='phone']) .editor.study .field.compact {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    min-height: 0;
    padding: 0;
    border-top: 0;
    background: transparent;
  }

  :global(html[data-device='phone']) .editor .field + .field,
  :global(html[data-device='phone']) .editor.study .field + .field {
    border-top: 0;
  }

  :global(html[data-device='phone']) .editor .field:focus-within,
  :global(html[data-device='phone']) .editor.study .field:focus-within {
    background: transparent;
  }

  :global(html[data-device='phone']) .editor .field-label,
  :global(html[data-device='phone']) .editor.study .field-label {
    align-items: center;
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-weight: 700;
    line-height: 1.45;
  }

  :global(html[data-device='phone']) .editor textarea,
  :global(html[data-device='phone']) .editor .field.block textarea,
  :global(html[data-device='phone']) .editor .field.compact textarea,
  :global(html[data-device='phone']) .editor.study textarea,
  :global(html[data-device='phone']) .editor.study .field.block textarea,
  :global(html[data-device='phone']) .editor.study .field.compact textarea {
    min-height: 0;
    padding: 10px 12px;
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-field-box-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
    resize: vertical;
  }

  :global(html[data-device='phone']) .editor .media-cell,
  :global(html[data-device='phone']) .editor.study .media-cell {
    align-items: center;
    min-height: 46px;
    padding: 6px 12px;
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-field-box-radius);
    background: var(--dims-paper);
  }

  :global(html[data-device='phone']) .editor .field.block .media-cell,
  :global(html[data-device='phone']) .editor.study .field.block .media-cell {
    padding-top: 6px;
  }

  :global(html[data-device='phone']) .editor .attach-button {
    min-height: 32px;
  }
</style>
