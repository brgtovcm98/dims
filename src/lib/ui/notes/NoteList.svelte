<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { SvelteSet } from 'svelte/reactivity';
  import { saveNoteLocally } from '../../client/write/actions/note.js';
  import { setCardSuspendedLocally } from '../../client/write/actions/card.js';
  import { resetCardLocally } from '../../client/write/actions/reset.js';
  import type {
    CardRow,
    DeckRow,
    NoteRow,
    NoteTagRow,
    NoteTypeRow,
    NoteTypeVersionRow,
    SettingsRow
  } from '../../client/db/tables.js';
  import {
    buildDeckFilterOptions,
    buildNoteListItems,
    collectTags,
    countReviewBadge,
    EMPTY_FILTERS,
    filterNoteItems,
    type NoteFilters
  } from './model.js';
  import { deleteNoteThroughContract, noteDeleteAvailable } from './delete-contract.js';
  import { parseTagInput } from './editor.js';
  import { getNoteScreenStore } from './store.js';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import NoteTable from './NoteTable.svelte';
  import ReviewPanel from './ReviewPanel.svelte';
  import Icon from '../components/Icon.svelte';
  import { getRuntime } from '../runtime.js';
  import { app } from '../state/app.svelte.js';

  const store = getNoteScreenStore();
  const deleteReady = noteDeleteAvailable();

  let loading = $state(true);
  let error = $state('');
  let notice = $state('');

  let notes = $state<NoteRow[]>([]);
  let cards = $state<CardRow[]>([]);
  let tags = $state<NoteTagRow[]>([]);
  let decks = $state<DeckRow[]>([]);
  let types = $state<NoteTypeRow[]>([]);
  let versions = $state<NoteTypeVersionRow[]>([]);
  let settings = $state<SettingsRow | null>(null);

  let filters = $state<NoteFilters>({ ...EMPTY_FILTERS });
  const selected = new SvelteSet<string>();
  let panelNoteId = $state<string | null>(null);
  let bulkDeckId = $state('');
  let bulkTag = $state('');
  let busy = $state(false);

  let confirmState = $state<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  let items = $derived(buildNoteListItems({ notes, cards, tags, decks, types, settings }));
  let visible = $derived(filterNoteItems(items, filters));
  let reviewBadge = $derived(countReviewBadge(items));
  let allTags = $derived(collectTags(items));
  let deckOptions = $derived(buildDeckFilterOptions(decks));
  let now = $derived(Date.now());

  onMount(() => {
    app.init();
    void load();
    const unsubscribe = getRuntime().bus.subscribe((message) => {
      if (
        message.tables.some((table) =>
          ['note', 'card', 'note_tag', 'deck', 'note_type', 'note_type_version'].includes(table)
        )
      ) {
        void load(false);
      }
    });
    return () => unsubscribe();
  });

  async function load(showLoading = true) {
    if (showLoading) loading = true;
    error = '';
    try {
      const [noteRows, cardRows, tagRows, deckRows, typeRows, versionRows, settingsRow] =
        await Promise.all([
          store.db.note.filter((row) => row.deleted_at === null).toArray(),
          store.db.card.filter((row) => row.deleted_at === null).toArray(),
          store.db.note_tag.filter((row) => row.deleted_at === null).toArray(),
          store.db.deck.filter((row) => row.deleted_at === null).toArray(),
          store.db.note_type.toArray(),
          store.db.note_type_version.toArray(),
          store.db.settings.get('singleton')
        ]);
      notes = noteRows;
      cards = cardRows;
      tags = tagRows;
      decks = deckRows;
      types = typeRows;
      versions = versionRows;
      settings = settingsRow ?? null;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '노트를 불러오지 못했습니다';
    } finally {
      loading = false;
    }
  }

  function toggle(id: string) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }

  function openRow(id: string, event: MouseEvent) {
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
      event.preventDefault();
      panelNoteId = id;
    }
  }

  async function noteTags(noteId: string): Promise<string[]> {
    return tags.filter((row) => row.note_id === noteId).map((row) => row.tag);
  }

  async function selectedNotes(): Promise<NoteRow[]> {
    return notes.filter((row) => selected.has(row.id));
  }

  async function runBulk(work: (note: NoteRow) => Promise<void>) {
    if (selected.size === 0) return;
    busy = true;
    error = '';
    try {
      for (const note of await selectedNotes()) await work(note);
      selected.clear();
      await load();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '일괄 작업에 실패했습니다';
    } finally {
      busy = false;
    }
  }

  async function moveSelected() {
    if (!bulkDeckId) return;
    await runBulk(async (note) => {
      await saveNoteLocally(store, {
        id: note.id,
        deckId: bulkDeckId,
        notetype: note.notetype,
        versionId: note.version_id,
        fields: note.fields,
        tags: await noteTags(note.id),
        status: note.status,
        source: note.source,
        sourceRef: note.source_ref
      });
    });
    notice = '덱을 옮겼습니다';
  }

  async function editTags(mode: 'add' | 'remove') {
    const wanted = parseTagInput(bulkTag);
    if (wanted.length === 0) return;
    await runBulk(async (note) => {
      const current = await noteTags(note.id);
      const next =
        mode === 'add'
          ? [...current, ...wanted.filter((tag) => !current.includes(tag))]
          : current.filter((tag) => !wanted.includes(tag));
      await saveNoteLocally(store, {
        id: note.id,
        deckId: note.deck_id,
        notetype: note.notetype,
        versionId: note.version_id,
        fields: note.fields,
        tags: next,
        status: note.status,
        source: note.source,
        sourceRef: note.source_ref
      });
    });
    bulkTag = '';
    notice = mode === 'add' ? '태그를 추가했습니다' : '태그를 제거했습니다';
  }

  async function setSuspended(suspended: boolean) {
    await runBulk(async (note) => {
      for (const card of cards.filter((row) => row.note_id === note.id)) {
        await setCardSuspendedLocally(store, { cardId: card.id, suspended });
      }
    });
    notice = suspended ? '카드를 보류했습니다' : '보류를 해제했습니다';
  }

  function askReset() {
    confirmState = {
      title: '기억 초기화',
      message:
        '선택한 노트의 카드를 신규 상태로 되돌립니다. 복습 기록은 남고 카드의 스케줄만 초기화됩니다.',
      confirmLabel: '초기화',
      run: async () => {
        await runBulk(async (note) => {
          for (const card of cards.filter((row) => row.note_id === note.id)) {
            await resetCardLocally(store, { cardId: card.id });
          }
        });
        notice = '기억을 초기화했습니다';
      }
    };
  }

  function askDelete() {
    const deletePanel = panelNoteId !== null && selected.has(panelNoteId);
    confirmState = {
      title: '노트를 삭제할까요?',
      message: `선택한 노트 ${selected.size}개를 삭제합니다. 삭제 후에는 되돌릴 수 없습니다.`,
      confirmLabel: '노트 삭제',
      run: async () => {
        await runBulk(async (note) => {
          await deleteNoteThroughContract(store, note.id);
        });
        if (deletePanel) panelNoteId = null;
        notice = '노트를 삭제했습니다';
      }
    };
  }

  function editSelected() {
    const id = [...selected][0];
    if (!id) return;
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
      panelNoteId = id;
    } else {
      void goto(resolve('/(local)/notes/[id]', { id }));
    }
  }

  async function runConfirm() {
    const action = confirmState;
    confirmState = null;
    if (action) await action.run();
  }

  function resetFilters() {
    const tab = filters.tab;
    filters = { ...EMPTY_FILTERS, tab };
  }
</script>

<div class="notes-screen">
  <header class="head">
    <div>
      <h1>노트</h1>
      <p class="sub">검색·편집과 AI 검토 대기 노트를 한곳에서 봅니다.</p>
    </div>
    <div class="head-actions">
      <a class="primary" href={resolve('/(local)/notes/new')}>+ 노트 추가</a>
      <details class="more-menu">
        <summary class="more-button" aria-label="더보기"><Icon name="more" /></summary>
        <div class="more-pop">
          <a href={resolve('/(online)/import')}>임포트</a>
        </div>
      </details>
    </div>
  </header>

  <nav class="tabs" aria-label="노트 보기">
    <button
      type="button"
      class:active={filters.tab === 'notes'}
      aria-pressed={filters.tab === 'notes'}
      onclick={() => (filters.tab = 'notes')}
    >
      전체 노트
    </button>
    <button
      type="button"
      class:active={filters.tab === 'review'}
      aria-pressed={filters.tab === 'review'}
      onclick={() => (filters.tab = 'review')}
    >
      AI 검토
      {#if reviewBadge > 0}<span class="badge">{reviewBadge}</span>{/if}
    </button>
  </nav>

  {#if filters.tab === 'review'}
    <ReviewPanel
      {notes}
      {cards}
      {tags}
      {decks}
      {types}
      {versions}
      online={app.online}
      onRefresh={() => load(false)}
    />
  {:else}
    <section class="filters" aria-label="노트 필터">
      <label class="search">
        <span>검색</span>
        <input type="search" placeholder="노트 내용 검색" bind:value={filters.search} />
      </label>

      <label>
        <span>그룹·덱</span>
        <select bind:value={filters.deck}>
          <option value="all">전체</option>
          {#each deckOptions as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </label>

      <label>
        <span>태그</span>
        <select bind:value={filters.tag}>
          <option value="all">전체</option>
          {#each allTags as tag (tag)}
            <option value={tag}>{tag}</option>
          {/each}
        </select>
      </label>

      <label>
        <span>노트 유형</span>
        <select bind:value={filters.notetype}>
          <option value="all">전체</option>
          {#each types as type (type.id)}
            <option value={type.id}>{type.name}</option>
          {/each}
        </select>
      </label>

      {#if filters.tab === 'notes'}
        <label>
          <span>노트 상태</span>
          <select bind:value={filters.status}>
            <option value="all">전체</option>
            <option value="active">활성</option>
            <option value="draft">초안</option>
            <option value="pending_delete">삭제 대기</option>
          </select>
        </label>
      {/if}

      <label>
        <span>카드 상태</span>
        <select bind:value={filters.cardState}>
          <option value="all">전체</option>
          <option value="new">신규</option>
          <option value="learning">학습 중</option>
          <option value="review">복습</option>
          <option value="relearning">재학습</option>
        </select>
      </label>

      <label>
        <span>보류</span>
        <select bind:value={filters.suspended}>
          <option value="all">전체</option>
          <option value="yes">보류만</option>
          <option value="no">보류 제외</option>
        </select>
      </label>

      <label class="check">
        <input type="checkbox" bind:checked={filters.leech} />
        <span>거머리만</span>
      </label>

      <button type="button" class="ghost" onclick={resetFilters}>필터 초기화</button>
    </section>

    {#if selected.size > 0}
      <section class="bulk" aria-label="선택한 노트 작업">
        <strong>{selected.size}개 선택</strong>

        <label>
          덱 이동
          <select bind:value={bulkDeckId}>
            <option value="">덱 선택</option>
            {#each decks as deck (deck.id)}
              <option value={deck.id}>
                {deck.group_name ? `${deck.group_name} / ${deck.name}` : deck.name}
              </option>
            {/each}
          </select>
        </label>
        <button type="button" onclick={moveSelected} disabled={!bulkDeckId || busy}>이동</button>

        <label>
          태그
          <input bind:value={bulkTag} placeholder="태그 입력" />
        </label>
        <button type="button" onclick={() => editTags('add')} disabled={busy}>추가</button>
        <button type="button" onclick={() => editTags('remove')} disabled={busy}>제거</button>

        <button type="button" onclick={() => setSuspended(true)} disabled={busy}>보류</button>
        <button type="button" onclick={() => setSuspended(false)} disabled={busy}>보류 해제</button>
        <button type="button" onclick={askReset} disabled={busy}>기억 초기화</button>
        <button type="button" onclick={editSelected} disabled={busy || selected.size !== 1}>
          편집
        </button>
        <button
          type="button"
          class="danger"
          onclick={askDelete}
          disabled={busy || !deleteReady}
          title={deleteReady ? undefined : '삭제 동작 연결 대기 중'}
        >
          삭제
        </button>
      </section>
    {/if}

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    {#if notice}
      <p class="notice" role="status">{notice}</p>
    {/if}

    <div class="body">
      <div class="list">
        {#if loading}
          <p class="empty">불러오는 중…</p>
        {:else if notes.length === 0}
          <div class="empty">
            <p>노트가 없습니다.</p>
            <a class="primary" href={resolve('/(local)/notes/new')}>첫 노트 추가</a>
          </div>
        {:else}
          <NoteTable
            rows={visible}
            {selected}
            timezone={settings?.timezone ?? 'UTC'}
            {now}
            onToggle={toggle}
            onActivate={openRow}
          />
          <p class="count">{visible.length} / {items.length}개</p>
        {/if}
      </div>

      {#if panelNoteId}
        <aside class="panel" aria-label="노트 편집">
          {#key panelNoteId}
            <NoteEditor
              noteId={panelNoteId}
              mode="panel"
              onSaved={() => load()}
              onClose={() => (panelNoteId = null)}
              onDeleted={() => {
                panelNoteId = null;
                void load();
              }}
            />
          {/key}
        </aside>
      {/if}
    </div>
  {/if}
</div>

<ConfirmDialog
  open={confirmState !== null}
  title={confirmState?.title ?? ''}
  message={confirmState?.message ?? ''}
  confirmLabel={confirmState?.confirmLabel ?? '확인'}
  danger
  onconfirm={runConfirm}
  oncancel={() => (confirmState = null)}
/>

<style>
  .notes-screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    min-width: 0;
    max-width: 100%;
    padding: 24px;
    color: var(--dims-body);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 0 auto;
  }

  .more-menu {
    position: relative;
  }

  .more-button {
    list-style: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    cursor: pointer;
  }

  .more-button::-webkit-details-marker {
    display: none;
  }

  .more-pop {
    position: absolute;
    right: 0;
    top: 44px;
    z-index: 20;
    min-width: 140px;
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
  }

  .more-pop a {
    display: flex;
    align-items: center;
    min-height: 40px;
    padding: 0 10px;
    border-radius: var(--dims-radius);
    color: var(--dims-body);
    font-size: 14px;
    text-decoration: none;
  }

  .more-pop a:hover {
    background: var(--dims-soft);
  }

  h1 {
    margin: 0;
    font-size: 24px;
  }

  .sub {
    margin: 4px 0 0;
    color: var(--dims-ink-muted);
  }

  .primary {
    display: inline-flex;
    align-items: center;
    min-height: 40px;
    padding: 0 16px;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-weight: 600;
    text-decoration: none;
  }

  .tabs {
    display: flex;
    gap: 8px;
    border-bottom: 1px solid var(--dims-line);
  }

  .tabs button {
    min-height: 40px;
    padding: 0 12px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--dims-ink-muted);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .tabs button.active {
    border-bottom-color: var(--dims-ink);
    color: var(--dims-ink);
  }

  .badge {
    margin-left: 6px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
    font-size: 12px;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .filters label {
    display: grid;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    font-size: 12px;
    color: var(--dims-ink-muted);
  }

  .filters input,
  .filters select,
  .bulk input,
  .bulk select {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: 40px;
    padding: 0 8px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
  }

  .filters .search {
    flex: 1 1 220px;
    min-width: 0;
  }

  .filters .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
  }

  .filters .check input {
    width: 20px;
    height: 20px;
  }

  button {
    min-height: 40px;
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  button.danger {
    border-color: var(--dims-border-danger);
    color: var(--dims-danger);
  }

  .ghost {
    background: transparent;
  }

  .bulk {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
    padding: 12px;
    border: 1px solid var(--dims-ink);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
  }

  .bulk label {
    display: grid;
    gap: 4px;
    flex: 1 1 180px;
    min-width: 0;
    max-width: 100%;
    font-size: 12px;
  }

  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    min-width: 0;
    max-width: 100%;
  }

  .list {
    min-width: 0;
    max-width: 100%;
  }

  .panel {
    display: none;
    min-width: 0;
  }

  .count {
    margin: 8px 0 0;
    color: var(--dims-ink-muted);
    font-size: 12px;
  }

  .error {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .notice {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .empty {
    padding: 32px 12px;
    text-align: center;
    color: var(--dims-ink-muted);
  }

  @media (min-width: 1024px) {
    .body {
      grid-template-columns: minmax(0, 1fr) minmax(380px, 44%);
      align-items: start;
    }

    .panel {
      display: block;
      position: sticky;
      top: 16px;
      max-height: calc(100vh - 32px);
      overflow: auto;
    }
  }

  @media (max-width: 767px) {
    .notes-screen {
      padding: 16px;
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
    }

    .filters {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: end;
      gap: 8px;
    }

    .filters .search {
      grid-column: 1 / -1;
      flex: none;
      width: 100%;
      min-width: 0;
    }

    .filters label,
    .filters .check {
      width: 100%;
      min-width: 0;
      max-width: 100%;
    }

    .filters .check {
      display: flex;
      flex-direction: row;
      align-items: center;
    }

    .filters .ghost {
      grid-column: 1 / -1;
    }

    .bulk label {
      flex: 1 1 100%;
    }

    .bulk button {
      flex: 1 1 auto;
    }
  }
</style>
