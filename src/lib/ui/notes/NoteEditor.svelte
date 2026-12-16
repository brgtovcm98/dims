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
  import DeckPicker from '../components/DeckPicker.svelte';
  import Select from '../components/Select.svelte';
  import type { VersionApplyPlan } from '../../core/notetype/index.js';
  import { renderFaces } from '../../core/render/index.js';
  import type { RenderMode } from '../../core/render/types.js';
  import type { BuiltinNoteTypeId } from '../../core/render/types.js';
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
  import {
    cardStateLabel,
    deckLabel,
    defaultNoteTypeId,
    findDuplicateNote,
    formatDue
  } from './model.js';
  import { attachEditorFile } from './media.js';
  import { getNoteScreenStore } from './store.js';
  import { pathnameForResolve } from '../paths.js';
  import { app } from '../state/app.svelte.js';
  import { deleteNoteThroughContract, noteDeleteAvailable } from './delete-contract.js';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Icon from '../components/Icon.svelte';
  import CardView from '../components/CardView.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';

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

  interface PreviewCard {
    key: string;
    label: string;
    direction: string;
    front: string;
    back: string;
    mode: RenderMode;
    css: string;
  }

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
  let cardSummary = $derived.by(() => {
    if (cards.length === 0) return '예정 없음';
    const finite = cards
      .map((card) => card.due_at)
      .filter((value): value is number => Number.isFinite(value));
    if (finite.length === 0) return '예정 없음';
    const text = formatDue(Math.min(...finite), Date.now(), settings?.timezone ?? 'UTC');
    if (text === '지금') return '오늘 복습 예정';
    if (text === '—') return '예정 없음';
    return `다음 복습 ${text}`;
  });
  let cardSummaryDot = $derived.by(() => {
    if (cards.length === 0) return 'none';
    if (cards.some((card) => card.state === 1 || card.state === 3)) return 'learning';
    if (cards.some((card) => card.state === 2)) return 'review';
    return 'new';
  });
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
  let applySummary = $derived.by(() => {
    const plan = applyPlan;
    if (!plan) return [];
    return [
      { key: 'keep', label: '유지', count: plan.cards.keep.length },
      { key: 'create', label: '생성', count: plan.cards.create.length + plan.cards.revive.length },
      { key: 'drop', label: '제외', count: plan.cards.drop.length }
    ];
  });
  let applyChangeLine = $derived.by(() => {
    const plan = applyPlan;
    const from = applyFromDefinition;
    const to = applyTargetDefinition ?? definition;
    if (!plan || !from || !to) return '';
    const fromIds = new Set(from.fields.map((field) => field.id));
    const added = to.fields.filter((field) => !fromIds.has(field.id));
    const parts: string[] = [];
    if (added.length > 0) {
      parts.push(`필드 ${added.map((field) => `‘${field.name}’`).join(', ')}가 추가됩니다.`);
    }
    if (plan.droppedFields.length > 0) {
      parts.push(
        `필드 ${plan.droppedFields.map((field) => `‘${field.name}’`).join(', ')} 값이 제외됩니다.`
      );
    }
    if (parts.length === 0) parts.push('카드 구성과 필드 설정이 새 버전으로 바뀝니다.');
    return parts.join(' ');
  });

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

  function cardLabel(
    input: { cardOrd: number; templateId: string | null },
    typeId: string,
    def: NoteTypeDefinition
  ): string {
    if (typeId === 'reversed') {
      return input.cardOrd === 1 ? '뒤 → 앞' : '앞 → 뒤';
    }
    if (typeId === 'cloze') return `빈칸 ${input.cardOrd}`;
    if (typeId === 'type') return '입력형';
    if (input.templateId) {
      const template = def.templates.find((row) => row.id === input.templateId);
      return template?.name ?? input.templateId;
    }
    return `카드 ${input.cardOrd + 1}`;
  }

  function cardDirection(
    input: { cardOrd: number; templateId: string | null },
    typeId: string,
    def: NoteTypeDefinition
  ): string {
    if (typeId === 'reversed') {
      return input.cardOrd === 1 ? '뒷면 → 앞면' : '앞면 → 뒷면';
    }
    if (typeId === 'cloze') return `빈칸 c${input.cardOrd}`;
    if (typeId === 'basic' || typeId === 'type') return '앞면 → 뒷면';
    if (input.templateId) {
      const template = def.templates.find((row) => row.id === input.templateId);
      return template?.name ?? input.templateId;
    }
    return `카드 ${input.cardOrd + 1}`;
  }

  function stepPreview(delta: number) {
    if (previewCards.length === 0) return;
    activePreview = (activePreview + delta + previewCards.length) % previewCards.length;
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

      const builtin = isBuiltinNoteTypeId(snapshotTypeId);
      const next: PreviewCard[] = [];
      for (const card of computed) {
        const input = builtin
          ? {
              noteType: snapshotTypeId as BuiltinNoteTypeId,
              cardOrd: card.cardOrd,
              fields: snapshotFields,
              deckName: snapshotDeckLabel,
              tags: snapshotTags
            }
          : {
              noteType: snapshotTypeId,
              definition: snapshotDefinition,
              templateId: card.templateId ?? '',
              fields: snapshotFields,
              deckName: snapshotDeckLabel,
              tags: snapshotTags
            };
        // CardView sanitizes and isolates both modes (D 4절, J 7절), so the
        // preview renders exactly like the study screen — Shadow DOM and type
        // CSS included.
        const rendered = renderFaces(input);
        next.push({
          key: card.id,
          label: cardLabel(card, snapshotTypeId, snapshotDefinition),
          direction: cardDirection(card, snapshotTypeId, snapshotDefinition),
          front: rendered.front,
          back: rendered.back,
          mode: rendered.mode,
          // Type CSS applies to custom types only (StudyScreen does the same).
          css: builtin ? '' : snapshotDefinition.css
        });
      }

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

  async function deleteNote() {
    confirmOpen = false;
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
  <header class="editor-header">
    {#if mode === 'study'}
      {#if sheet}
        <div class="study-sheet-head">
          <button type="button" class="study-head-cancel" onclick={requestClose} disabled={saving}>
            취소
          </button>
          <h1 id="study-editor-title">노트 편집</h1>
          <button
            type="button"
            class="btn primary study-head-save"
            onclick={save}
            disabled={saving}
          >
            {saving ? '저장 중…' : '저장'}
          </button>
        </div>
      {:else}
        <div class="study-head-row">
          <div class="study-title-group">
            <h1 id="study-editor-title">노트 편집</h1>
            <span class="study-shortcut-chip">단축키 E</span>
          </div>
          <div class="study-tabs" role="tablist" aria-label="편집/미리보기 전환">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'edit'}
              class:active={mobileTab === 'edit'}
              onclick={() => (mobileTab = 'edit')}
            >
              편집
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'preview'}
              class:active={mobileTab === 'preview'}
              onclick={() => (mobileTab = 'preview')}
            >
              미리보기
            </button>
          </div>
          <button
            type="button"
            class="icon-close"
            aria-label="편집 닫기"
            title="닫기"
            onclick={requestClose}
          >
            <Icon name="close" />
          </button>
        </div>
      {/if}
    {:else if mode === 'panel'}
      <div class="panel-head-row">
        <div class="title-group">
          <div class="title-row">
            <h1>노트 편집</h1>
            {#if dirty}
              <span class="dirty">저장되지 않은 변경</span>
            {/if}
          </div>
        </div>
        <div class="panel-tabs" role="tablist" aria-label="편집/미리보기 전환">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'edit'}
            class:active={mobileTab === 'edit'}
            onclick={() => (mobileTab = 'edit')}
          >
            편집
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'preview'}
            class:active={mobileTab === 'preview'}
            onclick={() => (mobileTab = 'preview')}
          >
            미리보기
          </button>
        </div>
        <div class="panel-head-actions">
          {#if noteId}
            <a
              class="fullscreen-link"
              href={resolve('/(local)/notes/[id]', { id: noteId })}
              onclick={onFullscreenClick}
            >
              <Icon name="external" />
              전체 화면
            </a>
          {/if}
          <button
            type="button"
            class="icon-close"
            aria-label="편집 닫기"
            title="닫기"
            onclick={requestClose}
          >
            <Icon name="close" />
          </button>
        </div>
      </div>
    {:else}
      <div class="title-group">
        <div class="title-row">
          <h1>{noteId ? '노트 편집' : '노트 추가'}</h1>
          {#if dirty}
            <span class="dirty">저장되지 않은 변경</span>
          {/if}
        </div>
      </div>
      <div class="header-actions desktop-actions">
        <button type="button" class="btn secondary" onclick={requestClose}>취소</button>
        <button type="button" class="btn primary save-btn" onclick={save} disabled={saving}>
          {#if saving}
            <span class="spinner" aria-hidden="true"></span>
          {:else}
            <Icon name="check" />
          {/if}
          {saving ? '저장 중…' : saveLabel}
        </button>
      </div>
      <div class="header-actions mobile-actions">
        <button type="button" class="btn primary save-btn" onclick={save} disabled={saving}>
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>
    {/if}
  </header>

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
      <div class="study-mobile-tabs" role="tablist" aria-label="편집/미리보기 전환">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'edit'}
          class:active={mobileTab === 'edit'}
          onclick={() => (mobileTab = 'edit')}
        >
          편집
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'preview'}
          class:active={mobileTab === 'preview'}
          onclick={() => (mobileTab = 'preview')}
        >
          미리보기
        </button>
      </div>
    {/if}
    {#if mode === 'study' && definition}
      <div class="study-info-row">
        <span>유형: {selectedTypeName} (고정)</span>
        <span>덱: {deckLabelValue}</span>
      </div>
    {/if}

    {#if mode !== 'panel' && mode !== 'study'}
      <div class="mobile-tabs" role="tablist" aria-label="편집/미리보기 전환">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'edit'}
          class:active={mobileTab === 'edit'}
          onclick={() => (mobileTab = 'edit')}
        >
          편집
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'preview'}
          class:active={mobileTab === 'preview'}
          onclick={() => (mobileTab = 'preview')}
        >
          미리보기
        </button>
      </div>
    {/if}

    <div class="editor-body">
      <div class="editor-pane" inert={mode === 'study' && mobileTab === 'preview'}>
        {#if mode !== 'study'}
          <div class="form-grid">
            <div class="field-select deck-field">
              <label for="note-deck">
                <span class="label-desktop">덱</span>
                <span class="label-mobile">대상 덱</span>
              </label>
              <DeckPicker
                size="standard"
                id="note-deck"
                options={deckPickerOptions}
                bind:value={deckId}
                onchange={() => (dirty = true)}
              />
            </div>

            <div class="field-select type-field">
              <div class="label-row">
                <label for="note-type">노트 유형</label>
                <a class="type-manage" href={resolve('/(local)/note-types')}>노트 유형 관리</a>
              </div>
              <div class="type-select-wrap">
                <Select
                  size="standard"
                  id="note-type"
                  value={selectedTypeId}
                  onchange={onTypeChange}
                  disabled={Boolean(noteId)}
                >
                  {#each types.filter((type) => type.archived_at === null || type.id === selectedTypeId) as type (type.id)}
                    <option value={type.id}>{type.name}</option>
                  {/each}
                </Select>
                {#if noteId}
                  <span class="lock-icon" aria-hidden="true"><Icon name="lock" /></span>
                {/if}
              </div>
            </div>
          </div>
        {/if}

        {#if definition}
          <div class="field-box">
            {#if mode !== 'study'}
              <div class="format-toolbar" role="toolbar" aria-label="서식과 첨부">
                <button
                  type="button"
                  class="tb-btn bold"
                  aria-label="굵게"
                  title="굵게 (**텍스트**)"
                  onmousedown={(event) => event.preventDefault()}
                  onclick={() => insertMarkdownFormat('bold')}
                >
                  B
                </button>
                <button
                  type="button"
                  class="tb-btn italic"
                  aria-label="기울임"
                  title="기울임 (*텍스트*)"
                  onmousedown={(event) => event.preventDefault()}
                  onclick={() => insertMarkdownFormat('italic')}
                >
                  I
                </button>
                <button
                  type="button"
                  class="tb-btn code"
                  aria-label="코드"
                  title="코드 (`텍스트`)"
                  onmousedown={(event) => event.preventDefault()}
                  onclick={() => insertMarkdownFormat('code')}
                >
                  &lt;/&gt;
                </button>
                <span class="tb-divider" aria-hidden="true"></span>
                <button
                  type="button"
                  class="tb-btn labeled"
                  onclick={() => openMediaPicker('image')}
                >
                  <Icon name="image" />
                  <span>이미지</span>
                </button>
                <button
                  type="button"
                  class="tb-btn labeled"
                  onclick={() => openMediaPicker('audio')}
                >
                  <Icon name="audio" />
                  <span>오디오</span>
                </button>
                {#if selectedTypeId === 'cloze'}
                  <button
                    type="button"
                    class="cloze-btn"
                    onmousedown={(event) => event.preventDefault()}
                    onclick={() => insertCloze(activeMarkdownFieldId())}
                  >
                    <span aria-hidden="true">[…]</span> 클로즈
                  </button>
                {/if}
                <span class="tb-kind">Markdown</span>
              </div>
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

          <div class="tags">
            <label class="tags-label" for="note-tags">태그</label>
            <div class="tag-box">
              <span class="tag-icon" aria-hidden="true"><Icon name="tag" /></span>
              {#if tags.length > 0}
                <div class="chips">
                  {#each tags as tag (tag)}
                    <span class="chip">
                      {tag}
                      <button
                        type="button"
                        onclick={() => removeTag(tag)}
                        aria-label={`${tag} 제거`}
                      >
                        ×
                      </button>
                    </span>
                  {/each}
                </div>
              {/if}
              <input
                id="note-tags"
                bind:value={tagInput}
                onkeydown={onTagKeydown}
                placeholder={mode === 'study'
                  ? '+ 태그 추가'
                  : '태그 입력 후 Enter (예: 영어::구동사)'}
                list="tag-suggestions"
              />
              <datalist id="tag-suggestions">
                {#each suggestions as tag (tag)}
                  <option value={tag}></option>
                {/each}
              </datalist>
            </div>
          </div>

          {#if mode === 'study'}
            <div class="study-media-row">
              <button
                type="button"
                class="study-media-button"
                onclick={() => openMediaPicker()}
                disabled={saving}
              >
                미디어 첨부 (≤20MB)
              </button>
              <span class="study-card-summary">
                연결된 카드 {cards.length}장 · {cardSummary}
              </span>
            </div>
          {:else}
            <div class="mobile-tools">
              <button type="button" class="mobile-media-button" onclick={() => openMediaPicker()}>
                미디어 첨부
              </button>
            </div>
          {/if}

          {#if !original}
            <p class="persist-note">저장 후에도 덱, 노트 유형, 태그는 유지됩니다.</p>
          {/if}

          {#if missing.length > 0 || nested.length > 0 || noCards || duplicate || previewError || (error && definition) || notice}
            <div class="messages">
              {#if missing.length > 0}
                <AlertBanner tone="warning">
                  필수 값이 비어 있습니다:
                  {missing
                    .map((id) => definition?.fields.find((field) => field.id === id)?.name ?? id)
                    .join(', ')}
                </AlertBanner>
              {/if}
              {#if nested.length > 0}
                <AlertBanner tone="warning">
                  중첩 클로즈가 있습니다({nested.length}개 필드). 저장은 가능하지만 렌더링이 의도와
                  다를 수 있습니다.
                </AlertBanner>
              {/if}
              {#if noCards}
                <AlertBanner tone="alert">
                  카드가 0장이라 저장할 수 없습니다. 필수 값을 채우세요.
                </AlertBanner>
              {/if}
              {#if duplicate}
                <AlertBanner tone="warning">
                  같은 유형에 정렬 값이 같은 노트가 있습니다. 중복일 수 있습니다(저장 가능).
                </AlertBanner>
              {/if}
              {#if previewError}
                <AlertBanner tone="alert">{previewError}</AlertBanner>
              {/if}
              {#if error && definition}
                <AlertBanner tone="alert">{error}</AlertBanner>
              {/if}
              {#if notice}
                <AlertBanner tone="success">{notice}</AlertBanner>
              {/if}
            </div>
          {/if}

          {#if mode !== 'study'}
            <div class="left-footer">
              {#if original}
                <button
                  type="button"
                  class="delete-link"
                  onclick={() => (confirmOpen = true)}
                  disabled={saving || !deleteReady}
                  title={deleteReady ? undefined : '삭제 동작 연결 대기 중'}
                >
                  <Icon name="trash" /> 노트 삭제
                </button>
              {/if}
              {#if mode === 'panel' && original}
                <span class="card-status-chip">
                  <span>연결된 카드 {cards.length}장</span>
                  <span class="state-dot {cardSummaryDot}" aria-hidden="true"></span>
                  <span>{cardSummary}</span>
                </span>
              {/if}
              <div class="version-slot">
                {#if showApplyButton}
                  <span class="version-notice">새 버전이 있습니다.</span>
                  <button
                    type="button"
                    class="btn secondary apply-btn"
                    onclick={startVersionApply}
                    disabled={saving}
                  >
                    새 버전 적용
                  </button>
                {:else if currentVersion && currentVersion !== loadedVersionId && !original}
                  <span class="version-notice">현재 버전 {currentVersion}</span>
                {/if}
              </div>
            </div>
          {/if}
        {/if}
      </div>

      {#if definition}
        <section
          class="preview-pane"
          aria-label="카드 미리보기"
          inert={mode === 'study' && mobileTab !== 'preview'}
        >
          <div class="preview-panel">
            <div class="panel-head">
              <span class="panel-title"><Icon name="eye" /> 카드 미리보기</span>
              <div class="preview-nav">
                <button
                  type="button"
                  aria-label="이전 카드"
                  onclick={() => stepPreview(-1)}
                  disabled={previewCards.length <= 1}
                >
                  <Icon name="chevronLeft" />
                </button>
                <span>{previewCards.length ? activePreview + 1 : 0} / {previewCards.length}</span>
                <button
                  type="button"
                  aria-label="다음 카드"
                  onclick={() => stepPreview(1)}
                  disabled={previewCards.length <= 1}
                >
                  <Icon name="chevronRight" />
                </button>
              </div>
            </div>
            {#if previewCards.length === 0}
              <div class="preview-card empty-preview">
                <p class="empty">생성될 카드가 없습니다.</p>
              </div>
            {:else}
              <div class="preview-card">
                <div class="face">
                  {#key previewCards[activePreview]?.mode}
                    <CardView
                      html={previewCards[activePreview]?.front ?? ''}
                      mode={previewCards[activePreview]?.mode ?? 'blocks'}
                      face="front"
                      css={previewCards[activePreview]?.css ?? ''}
                      db={store.db}
                      online={app.online}
                    />
                  {/key}
                </div>
                <div class="face back">
                  {#key previewCards[activePreview]?.mode}
                    <CardView
                      html={previewCards[activePreview]?.back ?? ''}
                      mode={previewCards[activePreview]?.mode ?? 'blocks'}
                      face="back"
                      css={previewCards[activePreview]?.css ?? ''}
                      db={store.db}
                      online={app.online}
                    />
                  {/key}
                </div>
              </div>
            {/if}
          </div>

          {#if mode !== 'study'}
            <section
              class="generated-panel"
              class:status-panel={Boolean(original)}
              aria-label={original ? '카드 상태' : '생성될 카드'}
            >
              <div class="panel-head">
                <span class="panel-title">{original ? '카드 상태' : '생성될 카드'}</span>
                <span class="panel-count">{previewCards.length}장</span>
              </div>
              {#if previewCards.length === 0}
                <p class="empty">생성될 카드가 없습니다.</p>
              {:else}
                <table class="generated-table">
                  <thead class="visually-hidden">
                    <tr>
                      <th>카드</th>
                      <th>방향</th>
                      <th>상태</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each previewCards as card, index (card.key)}
                      {@const existing = cards.find((row) => row.id === card.key)}
                      <tr class:active={activePreview === index}>
                        <td class="gc-name">카드 {index + 1}</td>
                        <td class="gc-dir">{card.direction}</td>
                        <td class="gc-state">
                          {#if original && existing}
                            <span
                              class="state-dot"
                              class:learning={existing.state === 1 || existing.state === 3}
                              class:review={existing.state === 2}
                            ></span>
                            <span>{cardStateLabel(existing.state)}</span>
                            <span class="gc-due">
                              {formatDue(existing.due_at, Date.now(), settings?.timezone ?? 'UTC')}
                            </span>
                          {:else}
                            <span class="state-dot new"></span>
                            <span>신규</span>
                          {/if}
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              {/if}
              {#if isCustomType}
                <p class="generated-note">* 필수 입력 · 값이 없는 선택 필드는 숨겨집니다.</p>
              {/if}
            </section>
          {/if}
        </section>
      {/if}
    </div>

    {#if mode === 'panel'}
      <footer class="panel-footer">
        <button type="button" class="btn secondary" onclick={requestClose} disabled={saving}>
          취소
        </button>
        <button type="button" class="btn primary save-btn" onclick={save} disabled={saving}>
          {#if saving}
            <span class="spinner" aria-hidden="true"></span>
          {:else}
            <Icon name="check" />
          {/if}
          {saving ? '저장 중…' : saveLabel}
        </button>
      </footer>
    {:else if mode === 'study'}
      <footer class="study-footer">
        <p class="study-footer-note">닫으면 현재 카드를 다시 렌더링합니다.</p>
        {#if !sheet}
          <div class="study-footer-actions">
            <button type="button" class="btn secondary" onclick={requestClose} disabled={saving}>
              취소
            </button>
            <button type="button" class="btn primary save-btn" onclick={save} disabled={saving}>
              {#if saving}<span class="spinner" aria-hidden="true"></span>{/if}
              {saving ? '저장 중…' : '저장 후 돌아가기'}
            </button>
          </div>
        {/if}
      </footer>
    {/if}
  {/if}
</section>

<ConfirmDialog
  open={confirmOpen}
  title="노트를 삭제할까요?"
  description="이 노트와 카드, 태그를 삭제합니다. 삭제 후에는 되돌릴 수 없습니다."
  confirmLabel="노트 삭제"
  tone="danger"
  onconfirm={deleteNote}
  oncancel={() => (confirmOpen = false)}
/>

<ConfirmDialog
  open={leaveOpen}
  title="저장하지 않은 변경"
  description="저장하지 않은 변경 사항이 있습니다. 나가면 변경 내용이 사라집니다."
  confirmLabel="나가기"
  cancelLabel="취소"
  onconfirm={confirmLeave}
  oncancel={cancelLeave}
/>

<ConfirmDialog
  open={applyOpen}
  title="새 버전을 적용할까요?"
  confirmLabel={applyPlan && applyPlan.missingRequired.length > 0
    ? '새 버전으로 편집'
    : '버전 적용'}
  busy={applyingVersion || saving}
  onconfirm={confirmApplyDialog}
  oncancel={() => {
    applyOpen = false;
    applyPlan = null;
  }}
>
  {#if applyPlan && definition}
    <p class="apply-lead">이 노트에만 적용됩니다. 다른 노트는 변경되지 않습니다.</p>
    <div class="apply-summary" role="group" aria-label="카드 변경 요약">
      {#each applySummary as item (item.key)}
        <div class="apply-stat" data-key={item.key}>
          <span class="apply-stat-label">{item.label}</span>
          <strong class="apply-stat-value">{item.count}장</strong>
        </div>
      {/each}
    </div>
    {#if applyChangeLine}
      <p class="apply-change">{applyChangeLine}</p>
    {/if}
    <p class="apply-keep-note">기존 필드 값과 카드의 학습 기록이 유지됩니다.</p>
    {#if applyPlan.missingRequired.length > 0}
      <AlertBanner tone="warning">
        미입력 필수 필드:
        {applyPlan.missingRequired
          .map(
            (fieldId) =>
              (applyTargetDefinition?.fields ?? definition?.fields ?? []).find(
                (field) => field.id === fieldId
              )?.name ?? fieldId
          )
          .join(', ')}. 새 버전 필드로 편집한 뒤 저장하세요.
      </AlertBanner>
    {/if}
    {#if error}
      <AlertBanner tone="alert">{error}</AlertBanner>
    {/if}
    <details class="apply-details">
      <summary>자세히</summary>
      <div class="apply-details-body">
        <div class="apply-section">
          <h3>값 이전</h3>
          {#if Object.values(applyPlan.fields).some((value) => value.trim().length > 0)}
            <ul>
              {#each applyTargetDefinition?.fields ?? definition.fields as field (field.id)}
                {#if (applyPlan.fields[field.id] ?? '').trim().length > 0}
                  <li>
                    <strong>{field.name}</strong>:
                    {(applyPlan.fields[field.id] ?? '').length > 80
                      ? `${(applyPlan.fields[field.id] ?? '').slice(0, 80)}…`
                      : applyPlan.fields[field.id]}
                  </li>
                {/if}
              {/each}
            </ul>
          {:else}
            <p class="muted">유지할 필드 값이 없습니다.</p>
          {/if}
        </div>
        {#if applyPlan.droppedFields.length > 0}
          <div class="apply-section">
            <h3>제외될 필드 값</h3>
            <ul>
              {#each applyPlan.droppedFields as dropped (dropped.fieldId)}
                <li>
                  <strong>{dropped.name}</strong>:
                  {dropped.value.trim().length === 0 ? '(빈 값)' : dropped.value}
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        <div class="apply-section">
          <h3>카드</h3>
          <p>
            생성 {applyPlan.cards.create.length}장 · 유지 {applyPlan.cards.keep.length}장 · 제외
            {applyPlan.cards.drop.length}장
            {#if applyPlan.cards.revive.length > 0}
              · 되살림 {applyPlan.cards.revive.length}장
            {/if}
          </p>
          <p class="muted small">같은 템플릿 ID의 카드는 ID·복습 기록·학습 상태를 유지합니다.</p>
        </div>
      </div>
    </details>
  {/if}
</ConfirmDialog>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-3);
    min-width: 0;
    max-width: 100%;
    padding: 42px 60px var(--dims-space-4);
    width: 100%;
    margin: 0 auto;
    color: var(--dims-body);
  }

  .editor:not(.panel) {
    max-width: 1056px;
  }

  .editor.panel {
    padding: 28px var(--dims-space-4) 0;
    gap: var(--dims-space-2);
    min-height: 100%;
  }

  .panel-head-row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-width: 0;
    flex-wrap: wrap;
  }

  .panel-head-row .title-group {
    flex: 0 1 auto;
  }

  .panel-tabs {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .panel-tabs button {
    min-height: 31px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .panel-tabs button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .panel-head-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    margin-left: auto;
    flex: 0 0 auto;
  }

  .fullscreen-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 38px;
    padding: 0 var(--dims-space-1);
    border-radius: var(--dims-radius);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }

  .fullscreen-link:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .icon-close {
    display: grid;
    place-items: center;
    width: 38px;
    height: 40px;
    border: 0;
    border-radius: var(--dims-radius);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .icon-close:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .editor.panel .editor-body {
    flex: 1 1 auto;
    gap: var(--dims-space-3);
  }

  .editor.panel .form-grid {
    grid-template-columns: minmax(0, 314fr) minmax(0, 178fr);
    align-items: start;
  }

  .editor.panel .deck-field {
    order: 1;
  }

  .editor.panel .type-field {
    order: 2;
  }

  .editor.panel.panel-preview .editor-pane {
    display: none;
  }

  .editor.panel:not(.panel-preview) .preview-pane {
    display: none;
  }

  .panel-footer {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0 var(--dims-space-3);
    border-top: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .card-status-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 10px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .card-status-chip .state-dot {
    margin-right: 0;
  }

  .state-dot.none {
    background: transparent;
  }

  .editor-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding-bottom: var(--dims-space-3);
    border-bottom: 1px solid var(--dims-line);
    min-width: 0;
  }

  .title-group {
    min-width: 0;
  }

  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--dims-space-1);
  }

  h1 {
    margin: 0;
    font-size: var(--dims-text-xl);
    line-height: 1.35;
    font-weight: 700;
  }

  .editor.panel h1 {
    font-size: var(--dims-text-xl);
  }

  .dirty {
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
  }

  .mobile-actions {
    display: none;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border: 1px solid transparent;
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .btn.secondary {
    border-color: var(--dims-border);
  }

  .btn.secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .btn.primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .btn.primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .btn:disabled,
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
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

  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
    gap: 12px;
    min-width: 0;
  }

  .field-select {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .field-select label,
  .label-row label {
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink);
  }

  .label-mobile {
    display: none;
  }

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-height: 21px;
  }

  .type-manage {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .type-manage:hover {
    color: var(--dims-ink);
    text-decoration: underline;
  }

  .type-select-wrap {
    position: relative;
    min-width: 0;
  }

  .lock-icon {
    position: absolute;
    right: 30px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    color: var(--dims-ink-muted);
    pointer-events: none;
  }

  input,
  textarea {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
  }

  input {
    min-height: var(--dims-field-h);
    padding: 0 12px;
  }

  .field-box {
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    min-width: 0;
    max-width: 100%;
  }

  .format-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px;
    min-height: 48px;
    padding: 0 10px;
    background: var(--dims-soft);
    border-bottom: 1px solid var(--dims-line);
    border-radius: var(--dims-radius) var(--dims-radius) 0 0;
  }

  .tb-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    min-width: 32px;
    padding: 0 var(--dims-space-1);
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .tb-btn:hover:not(:disabled) {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .tb-btn.bold {
    font-weight: 800;
  }

  .tb-btn.italic {
    font-style: italic;
    font-weight: 700;
  }

  .tb-btn.code {
    font-family: var(--dims-font-mono);
    font-size: 12px;
  }

  .tb-btn.labeled {
    padding: 0 var(--dims-space-1);
    font-weight: 500;
  }

  .tb-btn.labeled :global(svg) {
    color: var(--dims-ink-muted);
  }

  .tb-divider {
    width: 1px;
    height: 20px;
    margin: 0 6px;
    background: var(--dims-line);
  }

  .cloze-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .cloze-btn:hover {
    background: var(--dims-tint);
  }

  .tb-kind {
    margin-left: auto;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    padding-left: var(--dims-space-1);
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
    padding: 14px 18px;
  }

  .field + .field {
    border-top: 1px solid var(--dims-line);
  }

  .field.block {
    grid-template-columns: minmax(0, 1fr);
  }

  .field.compact {
    grid-template-columns: 108px minmax(0, 1fr);
    align-items: center;
    gap: var(--dims-space-1);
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
    font-size: var(--dims-text-sm);
    font-weight: 600;
    line-height: 1.4;
  }

  .field.block .field-label {
    font-size: var(--dims-text-sm);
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
    padding: 4px 0 2px;
    resize: vertical;
    line-height: 1.6;
    font-size: var(--dims-text-md);
    color: var(--dims-ink);
  }

  .field.block textarea {
    min-height: 64px;
  }

  .field.compact textarea {
    min-height: 44px;
    padding: 10px 0;
    resize: vertical;
    line-height: 1.45;
    font-size: var(--dims-text-md);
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

  .tags {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .tags-label {
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink);
  }

  .tag-box {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-height: 49px;
    padding: 6px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .tag-box:focus-within {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .tag-icon {
    display: inline-flex;
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  .chip button {
    min-height: 20px;
    padding: 0 2px;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .tag-box input {
    flex: 1 1 120px;
    min-height: 32px;
    width: auto;
    border: 0;
    padding: 0 2px;
    background: transparent;
    font-size: var(--dims-text-sm);
  }

  .tag-box input:focus-visible {
    outline: none;
  }

  .mobile-tools {
    display: none;
  }

  .mobile-media-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .persist-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .messages {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    margin: 0;
  }

  .left-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    min-height: 38px;
  }

  .delete-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 38px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--dims-danger);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .delete-link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .version-slot {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    margin-left: auto;
  }

  .version-notice {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .apply-btn {
    min-height: 36px;
  }

  .preview-pane {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  .preview-panel {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    padding: 20px;
    background: var(--dims-tint);
    border-radius: var(--dims-radius-lg);
    min-width: 0;
  }

  .panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .panel-title {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 700;
  }

  .panel-title :global(svg) {
    color: var(--dims-ink-muted);
  }

  .panel-count {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .preview-nav {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 34px;
    padding: 0 4px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-variant-numeric: tabular-nums;
  }

  .preview-nav button {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .preview-nav button:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .preview-card {
    display: flex;
    flex-direction: column;
    min-height: 423px;
    padding: 20px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    justify-content: center;
    min-width: 0;
  }

  .preview-card.empty-preview {
    min-height: 220px;
  }

  .preview-card .face {
    padding: 14px 4px;
    min-width: 0;
  }

  .preview-card .face.back {
    border-top: 1px solid var(--dims-line);
  }

  .preview-card :global(.card-host) {
    text-align: center;
  }

  .generated-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px 20px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    min-width: 0;
  }

  .generated-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }

  .generated-table td {
    padding: var(--dims-space-1) 0;
    vertical-align: middle;
    font-size: var(--dims-text-sm);
    border-top: 1px solid var(--dims-line);
  }

  .generated-table tbody tr:first-child td {
    border-top: 0;
  }

  .generated-table tr.active td {
    font-weight: 600;
  }

  .gc-name {
    width: 70px;
    color: var(--dims-ink);
    font-weight: 600;
  }

  .gc-dir {
    color: var(--dims-body);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-right: var(--dims-space-1) !important;
  }

  .gc-state {
    width: 104px;
    text-align: right;
    color: var(--dims-ink-muted);
    white-space: nowrap;
  }

  .gc-due {
    display: block;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    font-weight: 400;
  }

  .state-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--dims-ink-muted);
    vertical-align: middle;
  }

  .state-dot.new {
    background: var(--dims-ink);
  }

  .state-dot.learning {
    background: var(--dims-learning);
  }

  .state-dot.review {
    background: var(--dims-review);
  }

  .generated-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .empty {
    padding: var(--dims-space-2);
    text-align: center;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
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

  .apply-lead,
  .apply-change,
  .apply-keep-note {
    margin: 0;
    font-size: var(--dims-text-sm);
  }

  .apply-change {
    color: var(--dims-ink);
    font-weight: 600;
  }

  .apply-keep-note {
    color: var(--dims-ink-muted);
  }

  .apply-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--dims-space-1);
    padding: 14px 20px;
    background: var(--dims-canvas);
    border-radius: var(--dims-radius);
  }

  .apply-stat {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .apply-stat-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .apply-stat-value {
    font-size: var(--dims-text-lg);
    line-height: 1.25;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .apply-details {
    border-top: 1px solid var(--dims-line);
    padding-top: 10px;
    font-size: var(--dims-text-sm);
  }

  .apply-details summary {
    cursor: pointer;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .apply-details-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 10px;
  }

  .apply-section {
    display: grid;
    gap: 4px;
  }

  .apply-section h3 {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .apply-section ul {
    margin: 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
    font-size: var(--dims-text-xs);
  }

  .apply-section p {
    margin: 0;
    font-size: var(--dims-text-xs);
  }

  .apply-section .small {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  @media (min-width: 768px) {
    .editor:not(.panel) .editor-body {
      grid-template-columns: minmax(0, 508fr) minmax(0, 396fr);
      align-items: start;
    }

    .editor:not(.panel) .form-grid {
      grid-template-columns: minmax(0, 314fr) minmax(0, 178fr);
      align-items: start;
    }

    .editor:not(.panel) .deck-field {
      order: 1;
    }

    .editor:not(.panel) .type-field {
      order: 2;
    }
  }

  @media (max-width: 767px) {
    .editor:not(.panel) {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }

    .editor:not(.panel) .editor-header {
      padding-bottom: var(--dims-space-2);
      align-items: center;
    }

    .editor:not(.panel) h1 {
      font-size: var(--dims-text-xl);
    }

    .desktop-actions {
      display: none;
    }

    .mobile-actions {
      display: flex;
    }

    .mobile-actions .btn {
      min-height: var(--dims-field-compact-h);
      padding: 0 12px;
      border-radius: var(--dims-radius);
    }

    .mobile-tabs {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 4px;
      padding: 4px;
      border-radius: var(--dims-radius);
      background: var(--dims-soft);
    }

    .mobile-tabs button {
      min-height: 26px;
      border: 0;
      border-radius: var(--dims-radius-sm);
      background: transparent;
      color: var(--dims-ink-muted);
      font: inherit;
      font-size: var(--dims-text-xs);
      font-weight: 600;
      cursor: pointer;
    }

    .mobile-tabs button.active {
      background: var(--dims-paper);
      color: var(--dims-ink);
      box-shadow: var(--dims-shadow-control);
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

    .form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--dims-space-1);
    }

    .deck-field {
      order: 2;
    }

    .type-field {
      order: 1;
    }

    .label-desktop {
      display: none;
    }

    .label-mobile {
      display: inline;
    }

    input {
      min-height: var(--dims-field-compact-h);
      padding: 0 var(--dims-space-1);
      font-size: var(--dims-text-sm);
    }

    .type-manage {
      font-size: 11px;
    }

    .format-toolbar {
      display: none;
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
      font-size: var(--dims-text-sm);
    }

    .field.compact textarea {
      min-height: 48px;
      padding: 10px 0;
      font-size: var(--dims-text-sm);
    }

    .tag-box {
      min-height: 41px;
      padding: 4px 10px;
      gap: 4px;
    }

    .chip {
      min-height: 24px;
      font-size: var(--dims-text-xs);
    }

    .tag-box input {
      min-height: 30px;
      font-size: var(--dims-text-xs);
    }

    .mobile-tools {
      display: flex;
    }

    .persist-note {
      font-size: var(--dims-text-xs);
    }

    .left-footer {
      gap: var(--dims-space-1);
    }

    .version-slot {
      flex-wrap: wrap;
    }

    .preview-panel {
      padding: 14px;
    }

    .preview-card {
      min-height: 300px;
      padding: 14px;
    }

    .generated-panel {
      padding: 14px;
    }

    .apply-summary {
      padding: 12px 14px;
    }

    .apply-stat-value {
      font-size: var(--dims-text-md);
    }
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

  .editor.study .editor-header {
    padding: 0;
    border-bottom: 0;
    align-items: center;
  }

  .study-head-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
  }

  .study-title-group {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 1 1 auto;
    min-width: 0;
  }

  .editor.study h1 {
    margin: 0;
    font-size: var(--dims-text-lg);
    line-height: 1.3;
    font-weight: 700;
    white-space: nowrap;
  }

  .study-shortcut-chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .study-tabs {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    flex: 0 0 auto;
  }

  .study-tabs button,
  .study-mobile-tabs button {
    min-height: 31px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .study-tabs button.active,
  .study-mobile-tabs button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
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
    padding: 10px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    line-height: 1.5;
    resize: vertical;
  }

  .editor.study .field.block textarea {
    min-height: 46px;
  }

  .editor.study .field.compact textarea {
    min-height: 44px;
    padding: 10px 12px;
  }

  .editor.study .tags {
    gap: 6px;
  }

  .editor.study .tag-box {
    min-height: 40px;
    padding: 4px var(--dims-space-1);
    gap: 4px;
  }

  .editor.study .chip {
    min-height: 24px;
    font-size: var(--dims-text-xs);
  }

  .editor.study .tag-box input {
    min-height: 28px;
    font-size: var(--dims-text-xs);
  }

  .study-media-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
    min-width: 0;
  }

  .study-media-button {
    display: inline-flex;
    align-items: center;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .study-media-button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .study-media-button:disabled {
    opacity: 0.5;
  }

  .study-card-summary {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .editor.study .preview-panel {
    padding: var(--dims-space-2);
    background: var(--dims-tint);
  }

  .editor.study .preview-card {
    min-height: 300px;
    padding: var(--dims-space-2);
  }

  .editor.study.study-preview .editor-pane {
    display: none;
  }

  .editor.study:not(.study-preview) .preview-pane {
    display: none;
  }

  .editor.study .messages {
    gap: var(--dims-space-1);
  }

  .study-footer {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 0 20px;
    border-top: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .study-footer-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .study-footer-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--dims-space-1);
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

  .editor.study.sheet .editor-header {
    position: sticky;
    top: 0;
    z-index: 3;
    padding: calc(10px + env(safe-area-inset-top)) var(--dims-space-2) 10px;
    border-bottom: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .study-sheet-head {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
  }

  .study-sheet-head h1 {
    margin: 0;
    font-size: var(--dims-text-md);
    font-weight: 700;
    text-align: center;
  }

  .study-head-cancel {
    justify-self: start;
    min-height: 36px;
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .study-head-cancel:disabled {
    opacity: 0.5;
  }

  .study-head-save {
    justify-self: end;
    min-height: 36px;
    padding: 0 var(--dims-space-2);
    font-size: var(--dims-text-sm);
  }

  .study-mobile-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    margin: 12px var(--dims-space-2) 0;
    padding: 4px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .study-mobile-tabs button {
    min-height: 28px;
  }

  .editor.study.sheet .study-info-row {
    margin: 12px var(--dims-space-2) 0;
  }

  .editor.study.sheet .editor-body {
    flex: 0 0 auto;
    padding: var(--dims-space-2);
  }

  .editor.study.sheet .study-footer {
    position: static;
    padding: 0 var(--dims-space-2) calc(var(--dims-space-3) + env(safe-area-inset-bottom));
    border-top: 0;
    margin-top: 4px;
  }

  .editor.study.sheet .study-footer-note {
    font-size: var(--dims-text-xs);
  }

  .editor.study.sheet .preview-pane {
    padding: 0;
  }
</style>
