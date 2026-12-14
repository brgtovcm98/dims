<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { saveNoteLocally } from '../../client/write/actions/note.js';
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
  import { renderFaces } from '../../core/render/index.js';
  import { sanitizeHtml } from '../../core/render/sanitize.js';
  import type { BuiltinNoteTypeId } from '../../core/render/types.js';
  import { checksum } from '../../core/text/normalize.js';
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import {
    definitionOf,
    emptyFields,
    fieldKind,
    insertText,
    mediaReference,
    missingRequiredFields,
    nestedClozeFields,
    normalizeFieldValues,
    parseTagInput,
    tagSuggestions,
    wrapCloze
  } from './editor.js';
  import { cardStateLabel, deckLabel, findDuplicateNote, formatDue, statusLabel } from './model.js';
  import { attachEditorFile } from './media.js';
  import { getNoteScreenStore } from './store.js';
  import { deleteNoteThroughContract, noteDeleteAvailable } from './delete-contract.js';
  import CardPreview from './CardPreview.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    noteId = null,
    mode = 'page',
    onSaved,
    onDeleted,
    onClose
  }: {
    noteId?: string | null;
    mode?: 'page' | 'panel';
    onSaved?: (id: string) => void;
    onDeleted?: () => void;
    onClose?: () => void;
  } = $props();

  interface PreviewCard {
    key: string;
    label: string;
    front: string;
    back: string;
  }

  const store = getNoteScreenStore();
  const deleteReady = noteDeleteAvailable();
  const MEDIA_ACCEPT =
    'image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm';

  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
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

  let textareas: Record<string, HTMLTextAreaElement | undefined> = {};
  let previewUrls: string[] = [];
  let fieldMediaUrls: string[] = [];
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewSeq = 0;

  let suggestions = $derived(tagSuggestions(allTags, tagInput));
  let deckLabelValue = $derived(deckLabel(decks.find((deck) => deck.id === deckId)) ?? '');
  let currentVersion = $derived(
    types.find((type) => type.id === selectedTypeId)?.current_version_id ?? ''
  );

  onMount(() => {
    void loadAll();
  });

  onDestroy(() => {
    if (previewTimer) clearTimeout(previewTimer);
    revokePreviewUrls();
    revokeFieldMediaUrls();
  });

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
        const first = types.find((type) => type.archived_at === null);
        selectedTypeId = first?.id ?? '';
        deckId = decks[0]?.id ?? '';
        if (first) await loadVersion(first.current_version_id);
        fields = definition ? emptyFields(definition) : {};
      }

      await refreshPreview();
      await refreshFieldMedia();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '노트를 불러오지 못했습니다.';
    } finally {
      loading = false;
    }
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

  async function attachFile(fieldId: string, event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    error = '';
    try {
      const attached = await attachEditorFile(store, file);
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

  function revokePreviewUrls() {
    for (const url of previewUrls) URL.revokeObjectURL(url);
    previewUrls = [];
  }

  async function resolveMedia(html: string, urls: string[]): Promise<string> {
    const shas = [...html.matchAll(/\/media\/([0-9a-f]{64})/g)].map((match) => match[1]);
    if (shas.length === 0) return html;
    const map: Record<string, string> = {};
    for (const sha of new Set(shas)) {
      const cached = await store.db.media_cache.get(sha);
      if (!cached) continue;
      const url = URL.createObjectURL(cached.blob);
      urls.push(url);
      map[sha] = url;
    }
    return html.replace(/\/media\/([0-9a-f]{64})/g, (all, sha: string) => map[sha] ?? all);
  }

  function cardLabel(input: { cardOrd: number; templateId: string | null }): string {
    if (selectedTypeId === 'reversed') {
      return input.cardOrd === 1 ? '뒤 → 앞' : '앞 → 뒤';
    }
    if (selectedTypeId === 'cloze') return `빈칸 ${input.cardOrd}`;
    if (selectedTypeId === 'type') return '입력형';
    if (definition && input.templateId) {
      const template = definition.templates.find((row) => row.id === input.templateId);
      return template?.name ?? input.templateId;
    }
    return `카드 ${input.cardOrd + 1}`;
  }

  async function refreshPreview() {
    const seq = ++previewSeq;
    if (!definition || !loadedVersionId) {
      previewCards = [];
      missing = [];
      nested = [];
      noCards = false;
      return;
    }

    missing = missingRequiredFields(definition, fields);
    nested = nestedClozeFields(definition, fields);
    duplicate = null;

    const draftId = original?.id ?? 'draft-note';
    const computed = await computeCards(
      { id: draftId, notetype: selectedTypeId, fields },
      { id: loadedVersionId, typeId: selectedTypeId, definition }
    );
    noCards = computed.length === 0;

    const sortText = extractSortText(
      { id: draftId, notetype: selectedTypeId, fields },
      { id: loadedVersionId, typeId: selectedTypeId, definition }
    );
    const value = await checksum(sortText);
    const sameType = await store.db.note.filter((row) => row.notetype === selectedTypeId).toArray();
    duplicate = findDuplicateNote(sameType, selectedTypeId, value, original?.id ?? draftId) ?? null;

    if (seq !== previewSeq) return;

    const localUrls: string[] = [];
    const next: PreviewCard[] = [];
    for (const card of computed) {
      const input = isBuiltinNoteTypeId(selectedTypeId)
        ? {
            noteType: selectedTypeId as BuiltinNoteTypeId,
            cardOrd: card.cardOrd,
            fields,
            deckName: deckLabelValue,
            tags
          }
        : {
            noteType: selectedTypeId,
            definition,
            templateId: card.templateId ?? '',
            fields,
            deckName: deckLabelValue,
            tags
          };
      const rendered = renderFaces(input);
      const front = await resolveMedia(sanitizeHtml(rendered.front, rendered.mode), localUrls);
      const back = await resolveMedia(sanitizeHtml(rendered.back, rendered.mode), localUrls);
      next.push({
        key: card.id,
        label: cardLabel(card),
        front,
        back
      });
    }

    if (seq !== previewSeq) {
      for (const url of localUrls) URL.revokeObjectURL(url);
      return;
    }
    revokePreviewUrls();
    previewUrls = localUrls;
    activePreview = Math.min(activePreview, Math.max(next.length - 1, 0));
    previewCards = next;
  }

  async function save() {
    if (!definition || !loadedVersionId || !deckId) {
      error = '노트 유형과 덱을 먼저 선택하세요.';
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
</script>

<section class="editor" class:panel={mode === 'panel'}>
  <header>
    <div class="title-row">
      <h1>{noteId ? '노트 편집' : '노트 추가'}</h1>
      {#if dirty}
        <span class="dirty">저장되지 않은 변경</span>
      {/if}
      {#if mode === 'panel'}
        <button type="button" class="ghost" onclick={close} aria-label="편집 닫기">닫기</button>
      {:else}
        <a class="ghost" href={resolve('/(local)/notes')}>목록으로</a>
      {/if}
    </div>
    {#if original}
      <p class="meta">
        상태 {statusLabel(original.status)} · 버전 {original.version_id}
      </p>
    {/if}
  </header>

  {#if loading}
    <p class="empty">불러오는 중…</p>
  {:else if error && !definition}
    <p class="error" role="alert">{error}</p>
  {:else}
    <div class="form-grid">
      <label>
        <span>노트 유형</span>
        <select value={selectedTypeId} onchange={onTypeChange} disabled={Boolean(noteId)}>
          {#each types.filter((type) => type.archived_at === null || type.id === selectedTypeId) as type (type.id)}
            <option value={type.id}>{type.name}</option>
          {/each}
        </select>
      </label>

      <label>
        <span>덱</span>
        <select bind:value={deckId}>
          {#each decks as deck (deck.id)}
            <option value={deck.id}>{deckLabel(deck)}</option>
          {/each}
        </select>
      </label>
    </div>

    <p class="link-line">
      노트 유형 관리는 P09 화면에서 합니다.
      {#if currentVersion && currentVersion !== loadedVersionId}
        <span> · 현재 버전 {currentVersion}</span>
      {/if}
    </p>

    {#if definition}
      <div class="fields">
        {#each definition.fields as field (field.id)}
          {@const kind = fieldKind(definition, field.id)}
          <div class="field">
            <label for={`field-${field.id}`}>
              <span>{field.name}</span>
              {#if field.required}<span class="required">필수</span>{/if}
              <span class="kind">
                {kind === 'markdown' ? 'Markdown' : kind === 'image' ? '이미지' : '오디오'}
              </span>
            </label>
            <textarea
              id={`field-${field.id}`}
              bind:this={textareas[field.id]}
              value={fields[field.id] ?? ''}
              rows={kind === 'markdown' ? 4 : 2}
              oninput={(event) => setField(field.id, event.currentTarget.value)}></textarea>

            <div class="field-tools">
              {#if selectedTypeId === 'cloze'}
                <button type="button" class="tool" onclick={() => insertCloze(field.id)}>
                  빈칸 삽입
                </button>
              {/if}
              {#if kind === 'image' || kind === 'audio'}
                <label class="tool file">
                  {kind === 'image' ? '이미지 첨부' : '오디오 첨부'}
                  <input
                    type="file"
                    accept={MEDIA_ACCEPT}
                    onchange={(event) => attachFile(field.id, event)}
                  />
                </label>
                {#if mediaPreview[field.id]}
                  {#if kind === 'image'}
                    <img
                      class="media-preview"
                      src={mediaPreview[field.id]}
                      alt={`${field.name} 미리보기`}
                    />
                  {:else}
                    <audio class="media-preview" controls src={mediaPreview[field.id]}></audio>
                  {/if}
                {/if}
              {/if}
            </div>
          </div>
        {/each}
      </div>

      <div class="tags">
        <span class="tags-label">태그</span>
        <div class="chips">
          {#each tags as tag (tag)}
            <span class="chip">
              {tag}
              <button type="button" onclick={() => removeTag(tag)} aria-label={`${tag} 제거`}>
                ×
              </button>
            </span>
          {/each}
        </div>
        <input
          bind:value={tagInput}
          onkeydown={onTagKeydown}
          placeholder="태그 입력 후 Enter (예: 영어::구동사)"
          list="tag-suggestions"
        />
        <datalist id="tag-suggestions">
          {#each suggestions as tag (tag)}
            <option value={tag}></option>
          {/each}
        </datalist>
      </div>

      {#if missing.length > 0}
        <p class="warning" role="status">
          필수 값이 비어 있습니다:
          {missing
            .map((id) => definition?.fields.find((field) => field.id === id)?.name ?? id)
            .join(', ')}
        </p>
      {/if}
      {#if nested.length > 0}
        <p class="warning" role="status">
          중첩 클로즈가 있습니다({nested.length}개 필드). 저장은 가능하지만 렌더링이 의도와 다를 수
          있습니다.
        </p>
      {/if}
      {#if noCards}
        <p class="error" role="alert">카드가 0장이라 저장할 수 없습니다. 필수 값을 채우세요.</p>
      {/if}
      {#if duplicate}
        <p class="warning" role="status">
          같은 유형에 정렬 값이 같은 노트가 있습니다. 중복일 수 있습니다(저장 가능).
        </p>
      {/if}
      {#if error && definition}
        <p class="error" role="alert">{error}</p>
      {/if}
      {#if notice}
        <p class="notice" role="status">{notice}</p>
      {/if}

      <div class="actions">
        <button type="button" class="primary" onclick={save} disabled={saving}>
          {saving ? '저장 중…' : '저장'}
        </button>
        {#if original}
          <button
            type="button"
            class="danger"
            onclick={() => (confirmOpen = true)}
            disabled={saving || !deleteReady}
            title={deleteReady ? undefined : '삭제 동작 연결 대기 중'}
          >
            삭제
          </button>
        {/if}
      </div>

      {#if original && cards.length > 0}
        <section class="cards" aria-label="카드 상태">
          <h2>카드 상태</h2>
          <ul>
            {#each cards as card (card.id)}
              <li>
                <span class="card-name">
                  {cardLabel({ cardOrd: card.card_ord, templateId: card.template_id })}
                </span>
                <span>{cardStateLabel(card.state)}</span>
                <span>{formatDue(card.due_at, Date.now(), settings?.timezone ?? 'UTC')}</span>
                {#if card.suspended === 1}<span class="chip">보류</span>{/if}
                {#if card.lapses >= (settings?.leech_threshold ?? 8)}<span class="chip">
                    거머리
                  </span>{/if}
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      <section class="preview" aria-label="카드 미리보기">
        <div class="preview-head">
          <h2>미리보기</h2>
          <span>{previewCards.length}장</span>
        </div>
        {#if previewCards.length === 0}
          <p class="empty">생성될 카드가 없습니다.</p>
        {:else}
          <div class="preview-tabs" role="tablist">
            {#each previewCards as card, index (card.key)}
              <button
                type="button"
                role="tab"
                aria-selected={activePreview === index}
                class:active={activePreview === index}
                onclick={() => (activePreview = index)}
              >
                {card.label}
              </button>
            {/each}
          </div>
          <div class="faces">
            <div>
              <h3>앞면</h3>
              <CardPreview html={previewCards[activePreview]?.front ?? ''} label="앞면 미리보기" />
            </div>
            <div>
              <h3>뒷면</h3>
              <CardPreview html={previewCards[activePreview]?.back ?? ''} label="뒷면 미리보기" />
            </div>
          </div>
        {/if}
      </section>
    {/if}
  {/if}
</section>

<ConfirmDialog
  open={confirmOpen}
  title="노트 삭제"
  message="이 노트와 카드, 태그를 삭제합니다. 삭제 후에는 되돌릴 수 없습니다."
  confirmLabel="삭제"
  danger
  onconfirm={deleteNote}
  oncancel={() => (confirmOpen = false)}
/>

<style>
  .editor {
    display: grid;
    gap: 16px;
    padding: 24px;
    color: var(--dims-content-body, #24272c);
  }

  .editor.panel {
    padding: 16px;
  }

  header {
    display: grid;
    gap: 4px;
  }

  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  h1 {
    margin: 0;
    font-size: 22px;
  }

  h2 {
    margin: 0;
    font-size: 16px;
  }

  h3 {
    margin: 0 0 8px;
    font-size: 13px;
    color: var(--dims-content-muted, #5c626b);
  }

  .meta,
  .link-line {
    margin: 0;
    color: var(--dims-content-muted, #5c626b);
    font-size: 13px;
  }

  .dirty {
    color: var(--dims-content-warning, #7a5b00);
    font-size: 12px;
  }

  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 12px;
  }

  label {
    display: grid;
    gap: 4px;
    font-size: 13px;
    color: var(--dims-content-muted, #5c626b);
  }

  select,
  input,
  textarea {
    width: 100%;
    box-sizing: border-box;
    border: 1px solid var(--dims-border-control, #c4c8ce);
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-paper, #fff);
    color: var(--dims-content-body, #24272c);
    font: inherit;
  }

  select,
  input {
    min-height: 40px;
    padding: 0 8px;
  }

  textarea {
    padding: 8px;
    resize: vertical;
    line-height: 1.5;
  }

  .fields {
    display: grid;
    gap: 16px;
  }

  .field label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .required {
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--dims-surface-alert, #fdecea);
    color: var(--dims-content-danger, #a12b1f);
    font-size: 11px;
  }

  .kind {
    margin-left: auto;
    font-size: 11px;
    color: var(--dims-content-muted, #5c626b);
  }

  .field-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
  }

  button,
  .tool,
  .ghost {
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--dims-border-control, #c4c8ce);
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-paper, #fff);
    color: var(--dims-content-body, #24272c);
    font: inherit;
    cursor: pointer;
  }

  .ghost {
    display: inline-flex;
    align-items: center;
    border-color: transparent;
    background: transparent;
    text-decoration: none;
  }

  button.primary {
    border-color: transparent;
    background: var(--dims-surface-action, #2f6fed);
    color: var(--dims-content-inverse, #fff);
    font-weight: 600;
  }

  button.danger {
    border-color: var(--dims-border-danger, #d99);
    color: var(--dims-content-danger, #a12b1f);
  }

  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .file {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--dims-border-control, #c4c8ce);
    border-radius: var(--dims-radius-8, 8px);
    cursor: pointer;
    color: var(--dims-content-body, #24272c);
  }

  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }

  .media-preview {
    max-width: 100%;
    max-height: 160px;
    border-radius: var(--dims-radius-8, 8px);
  }

  .tags {
    display: grid;
    gap: 8px;
  }

  .tags-label {
    font-size: 13px;
    color: var(--dims-content-muted, #5c626b);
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
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--dims-surface-tint, #eef1f5);
    font-size: 12px;
  }

  .chip button {
    min-height: 20px;
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: inherit;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .cards ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 4px;
  }

  .cards li {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px;
    border: 1px solid var(--dims-border-line, #e6e8eb);
    border-radius: var(--dims-radius-8, 8px);
    font-size: 13px;
  }

  .card-name {
    font-weight: 600;
  }

  .preview {
    display: grid;
    gap: 8px;
  }

  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    color: var(--dims-content-muted, #5c626b);
  }

  .preview-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .preview-tabs button.active {
    border-color: var(--dims-border-selected, #b6cdfb);
    background: var(--dims-surface-tint, #eef4ff);
    font-weight: 600;
  }

  .faces {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 12px;
  }

  .warning {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-warning, #fff4d6);
    color: var(--dims-content-warning, #7a5b00);
  }

  .error {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-alert, #fdecea);
    color: var(--dims-content-danger, #a12b1f);
  }

  .notice {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-success, #e7f6ec);
    color: var(--dims-content-success, #1d6b37);
  }

  .empty {
    padding: 16px;
    text-align: center;
    color: var(--dims-content-muted, #5c626b);
  }

  @media (max-width: 767px) {
    .editor {
      padding: 16px;
    }
  }
</style>
