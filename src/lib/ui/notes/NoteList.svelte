<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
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
    deckLabel,
    EMPTY_FILTERS,
    filterNoteItems,
    NOTE_LIST_PANEL_QUERY,
    removeFromSelection,
    toggleAllSelection,
    toggleSelection,
    NOTE_LIST_PHONE_QUERY,
    type NoteFilters
  } from './model.js';
  import { deleteNoteThroughContract, noteDeleteAvailable } from './delete-contract.js';
  import { loadNoteDeleteInfo, type NoteDeleteInfo } from './note-delete.js';
  import { parseTagInput } from './editor.js';
  import { getNoteScreenStore } from './store.js';
  import BulkActionBar from './BulkActionBar.svelte';
  import BulkActionDialog from './BulkActionDialog.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import NoteDeleteDialog from '../components/NoteDeleteDialog.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import NoteCardList from './NoteCardList.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import NoteFilterBar from './NoteFilters.svelte';
  import NoteTable from './NoteTable.svelte';
  import ReviewPanel from './ReviewPanel.svelte';
  import Icon from '../components/Icon.svelte';
  import { getRuntime } from '../runtime.js';
  import { app } from '../state/app.svelte.js';
  import { detectDevice } from '../device.js';

  const store = getNoteScreenStore();
  const deleteReady = noteDeleteAvailable();

  let loading = $state(true);
  let showSkeleton = $state(false);
  let error = $state('');
  let notice = $state('');
  let isPhone = $state(false);
  let panelLayout = $state(false);

  let notes = $state.raw<NoteRow[]>([]);
  let cards = $state.raw<CardRow[]>([]);
  let tags = $state.raw<NoteTagRow[]>([]);
  let decks = $state.raw<DeckRow[]>([]);
  let types = $state.raw<NoteTypeRow[]>([]);
  let versions = $state.raw<NoteTypeVersionRow[]>([]);
  let settings = $state.raw<SettingsRow | null>(null);

  let filters = $state<NoteFilters>({ ...EMPTY_FILTERS });
  let selected = $state.raw<Set<string>>(new Set<string>());
  let panelNoteId = $state<string | null>(null);
  let panelDirty = $state(false);
  let pendingPanelId = $state<string | null>(null);
  let bulkDialog = $state<'deck' | 'tags' | null>(null);
  let busy = $state(false);

  let confirmState = $state<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);
  let singleDelete = $state<{
    noteId: string;
    panel: boolean;
    info: NoteDeleteInfo;
  } | null>(null);
  let singleDeleteSeq = 0;

  let items = $derived(buildNoteListItems({ notes, cards, tags, decks, types, settings }));
  let visible = $derived(filterNoteItems(items, filters));
  let reviewBadge = $derived(countReviewBadge(items));
  let allTags = $derived(collectTags(items));
  let deckOptions = $derived(buildDeckFilterOptions(decks));
  let filterResetKey = $derived(
    [
      filters.search,
      filters.deck,
      filters.tag,
      filters.notetype,
      filters.status,
      filters.cardState,
      filters.suspended,
      filters.leech ? '1' : '0'
    ].join('\u0000')
  );
  let selectState = $derived.by(() => {
    if (visible.length === 0) return 'none' as const;
    let any = false;
    let all = true;
    for (const row of visible) {
      if (selected.has(row.id)) any = true;
      else {
        all = false;
        if (any) break;
      }
    }
    return all ? ('all' as const) : any ? ('some' as const) : ('none' as const);
  });
  let now = $derived(Date.now());
  let deckChoices = $derived(
    decks
      .slice()
      .sort((left, right) => deckLabel(left).localeCompare(deckLabel(right)))
      .map((deck) => ({
        id: deck.id,
        label: deckLabel(deck),
        group: deck.group_name
      }))
  );

  onMount(() => {
    app.init();
    const skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    void load();
    const media = window.matchMedia(NOTE_LIST_PHONE_QUERY);
    const panelMedia = window.matchMedia(NOTE_LIST_PANEL_QUERY);
    const updateDevice = () => {
      const phoneDevice = detectDevice() === 'phone' || media.matches;
      isPhone = phoneDevice;
      panelLayout = !phoneDevice && panelMedia.matches;
    };
    updateDevice();
    media.addEventListener('change', updateDevice);
    panelMedia.addEventListener('change', updateDevice);
    window.addEventListener('resize', updateDevice);
    const onPageHide = () => cancelActivePhase2();
    window.addEventListener('pagehide', onPageHide);
    const unsubscribe = getRuntime().bus.subscribe((message) => {
      if (
        message.tables.some((table) =>
          ['note', 'card', 'note_tag', 'deck', 'note_type', 'note_type_version'].includes(table)
        )
      ) {
        void load(false);
      }
    });
    return () => {
      window.clearTimeout(skeletonTimer);
      window.removeEventListener('pagehide', onPageHide);
      loadToken += 1;
      cancelActivePhase2();
      unsubscribe();
      media.removeEventListener('change', updateDevice);
      panelMedia.removeEventListener('change', updateDevice);
      window.removeEventListener('resize', updateDevice);
    };
  });

  const PHASE2_CHUNK = 2000;
  let loadToken = 0;
  let activePhase2Cancel: (() => void) | null = null;

  function cancelActivePhase2(): void {
    const cancel = activePhase2Cancel;
    activePhase2Cancel = null;
    cancel?.();
  }

  function yieldToBrowser(): Promise<void> {
    if (typeof MessageChannel === 'undefined') {
      return new Promise((resolve) => setTimeout(resolve, 0));
    }
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(0);
    });
  }

  async function readChunks<T, K>(
    page: (after: K | undefined) => Promise<T[]>,
    lastKey: (rows: T[]) => K,
    isCurrent: () => boolean
  ): Promise<T[] | null> {
    const all: T[] = [];
    let after: K | undefined;
    for (;;) {
      const chunk = await page(after);
      if (!isCurrent()) return null;
      if (chunk.length === 0) break;
      for (const row of chunk) all.push(row);
      if (chunk.length < PHASE2_CHUNK) break;
      after = lastKey(chunk);
      await yieldToBrowser();
      if (!isCurrent()) return null;
    }
    return all;
  }

  async function load(showLoading = true) {
    cancelActivePhase2();
    const token = ++loadToken;
    let cancelled = false;
    if (showLoading) loading = true;
    error = '';
    try {
      // Small tables are started before the large note read so their results
      // are not stuck behind the note array clone on the main thread.
      const deckPromise = store.db.deck.toArray();
      const typePromise = store.db.note_type.toArray();
      const versionPromise = store.db.note_type_version.toArray();
      const settingsPromise = store.db.settings.get('singleton');
      const notePromise = store.db.note.toArray();
      const [deckRows, typeRows, versionRows, settingsRow, noteRows] = await Promise.all([
        deckPromise,
        typePromise,
        versionPromise,
        settingsPromise,
        notePromise
      ]);
      if (token !== loadToken) return;
      notes = noteRows.filter((row) => row.deleted_at === null);
      decks = deckRows.filter((row) => row.deleted_at === null);
      types = typeRows;
      versions = versionRows;
      settings = settingsRow ?? null;
      loading = false;

      // Cards and tags are needed for status chips, tags and due dates, but
      // reading them before the first rows delays initial paint by seconds.
      // Read them in small chunks after the first paint, yielding between
      // chunks so navigation/scroll input and a fresh visit never wait behind
      // one long IndexedDB clone.
      const cancelPhase2 = () => {
        cancelled = true;
      };
      activePhase2Cancel = cancelPhase2;
      const isCurrent = () => !cancelled && token === loadToken;
      const cardRows = await readChunks<CardRow, string>(
        (after) =>
          store.db.card
            .where(':id')
            .above(after ?? '')
            .limit(PHASE2_CHUNK)
            .toArray(),
        (rows) => rows[rows.length - 1]!.id,
        isCurrent
      );
      if (cardRows === null) return;
      const tagRows = await readChunks<NoteTagRow, [string, string]>(
        (after) =>
          store.db.note_tag
            .where(':id')
            .above(after ?? ['', ''])
            .limit(PHASE2_CHUNK)
            .toArray(),
        (rows) => {
          const last = rows[rows.length - 1]!;
          return [last.note_id, last.tag];
        },
        isCurrent
      );
      if (tagRows === null) return;
      if (activePhase2Cancel === cancelPhase2) activePhase2Cancel = null;
      cards = cardRows.filter((row) => row.deleted_at === null);
      tags = tagRows.filter((row) => row.deleted_at === null);
    } catch (cause) {
      if (token === loadToken && !cancelled) {
        error = cause instanceof Error ? cause.message : '노트를 불러오지 못했습니다';
        loading = false;
      }
    }
  }

  function toggle(id: string) {
    selected = toggleSelection(selected, id);
  }

  function toggleAll() {
    selected = toggleAllSelection(selected, visible, selectState === 'all');
  }

  function openPanel(id: string) {
    if (panelNoteId === id) return;
    if (panelNoteId !== null && panelDirty) {
      pendingPanelId = id;
      return;
    }
    panelDirty = false;
    panelNoteId = id;
  }

  function openRow(id: string, event: MouseEvent) {
    if (panelLayout) {
      event.preventDefault();
      openPanel(id);
    }
  }

  function editRow(id: string) {
    if (panelLayout) {
      openPanel(id);
    } else {
      void goto(resolve('/(local)/notes/[id]', { id }));
    }
  }

  function closePanel() {
    pendingPanelId = null;
    panelDirty = false;
    panelNoteId = null;
  }

  function confirmPanelSwitch() {
    const id = pendingPanelId;
    pendingPanelId = null;
    if (!id) return;
    panelDirty = false;
    panelNoteId = id;
  }

  function cancelPanelSwitch() {
    pendingPanelId = null;
  }

  async function noteTags(noteId: string): Promise<string[]> {
    return tags.filter((row) => row.note_id === noteId).map((row) => row.tag);
  }

  async function runBulkOn(ids: string[], work: (note: NoteRow) => Promise<void>) {
    if (ids.length === 0) return;
    busy = true;
    error = '';
    try {
      const idSet = new Set(ids);
      for (const note of notes.filter((row) => idSet.has(row.id))) await work(note);
      if (ids.some((id) => selected.has(id))) {
        selected = removeFromSelection(selected, ids);
      }
      await load(false);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '일괄 작업에 실패했습니다';
    } finally {
      busy = false;
    }
  }

  async function runBulk(work: (note: NoteRow) => Promise<void>) {
    if (selected.size === 0) return;
    await runBulkOn([...selected], work);
  }

  function openBulkDialog(kind: 'deck' | 'tags') {
    if (selected.size === 0) return;
    error = '';
    bulkDialog = kind;
  }

  async function applyBulkDialog(input: { deckId: string; addTags: string; removeTags: string }) {
    const add = parseTagInput(input.addTags);
    const remove = parseTagInput(input.removeTags);
    const removeSet = new Set(remove);
    const targetDeckId = input.deckId;
    if (!targetDeckId && add.length === 0 && remove.length === 0) return;

    busy = true;
    error = '';
    let deckMoved = false;
    let tagsChanged = false;
    let tagAdded = false;
    let tagRemoved = false;
    try {
      const targetIds = new Set([...selected]);
      for (const note of notes.filter((row) => targetIds.has(row.id))) {
        const current = await noteTags(note.id);
        const currentSet = new Set(current);
        const next = current.filter((tag) => !removeSet.has(tag));
        for (const tag of add) {
          if (!currentSet.has(tag) && !removeSet.has(tag)) next.push(tag);
        }
        const tagChanged =
          next.length !== current.length || next.some((tag) => !currentSet.has(tag));
        const deckChanged = Boolean(targetDeckId) && note.deck_id !== targetDeckId;
        if (!tagChanged && !deckChanged) continue;
        await saveNoteLocally(store, {
          id: note.id,
          deckId: deckChanged ? targetDeckId : note.deck_id,
          notetype: note.notetype,
          versionId: note.version_id,
          fields: note.fields,
          tags: tagChanged ? next : current,
          status: note.status,
          source: note.source,
          sourceRef: note.source_ref
        });
        if (deckChanged) deckMoved = true;
        if (tagChanged) {
          tagsChanged = true;
          if (next.some((tag) => !currentSet.has(tag))) tagAdded = true;
          if (current.some((tag) => removeSet.has(tag))) tagRemoved = true;
        }
      }
      selected = new Set<string>();
      await load(false);
      if (deckMoved && tagsChanged) notice = '덱을 옮기고 태그를 편집했습니다';
      else if (deckMoved) notice = '덱을 옮겼습니다';
      else if (tagsChanged) {
        notice =
          tagAdded && tagRemoved
            ? '태그를 편집했습니다'
            : tagAdded
              ? '태그를 추가했습니다'
              : '태그를 제거했습니다';
      } else notice = '변경 사항이 없습니다';
      bulkDialog = null;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '일괄 작업에 실패했습니다';
    } finally {
      busy = false;
    }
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

  function askDelete(targetIds?: string[]) {
    const ids = targetIds ?? [...selected];
    if (ids.length === 0) return;
    const deletePanel = panelNoteId !== null && ids.includes(panelNoteId);
    confirmState = {
      title: '노트를 삭제할까요?',
      message: `선택한 노트 ${ids.length}개를 삭제합니다. 삭제 후에는 되돌릴 수 없습니다.`,
      confirmLabel: '노트 삭제',
      run: async () => {
        await runBulkOn(ids, async (note) => {
          await deleteNoteThroughContract(store, note.id);
        });
        if (deletePanel) closePanel();
        notice = '노트를 삭제했습니다';
      }
    };
  }

  async function askDeleteOne(id: string) {
    const note = notes.find((row) => row.id === id);
    if (!note) return;
    const seq = ++singleDeleteSeq;
    const info = await loadNoteDeleteInfo(store.db, note);
    if (seq !== singleDeleteSeq) return;
    singleDelete = { noteId: id, panel: panelNoteId === id, info };
  }

  async function confirmDeleteOne() {
    const target = singleDelete;
    singleDelete = null;
    if (!target) return;
    await runBulkOn([target.noteId], async (note) => {
      await deleteNoteThroughContract(store, note.id);
    });
    if (target.panel) closePanel();
    notice = '노트를 삭제했습니다';
  }

  function editSelected() {
    const id = [...selected][0];
    if (!id) return;
    editRow(id);
  }

  async function runConfirm() {
    const action = confirmState;
    confirmState = null;
    if (action) await action.run();
  }
</script>

<div
  class="notes-screen"
  class:panel-layout={panelLayout}
  class:with-bulk={filters.tab === 'notes' && selected.size > 0}
>
  <header class="head">
    <h1>노트</h1>
    <div class="head-actions">
      <a class="primary" href={resolve('/(local)/notes/new')}>
        <Icon name="plus" />
        노트 추가
      </a>
      <details class="more-menu">
        <summary class="more-button" aria-label="더보기" title="더보기">
          <Icon name="more" />
        </summary>
        <div class="more-pop">
          <MenuPanel>
            <MenuItem href={resolve('/(online)/import')}>임포트</MenuItem>
          </MenuPanel>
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
    <NoteFilterBar bind:filters {deckOptions} {types} {allTags} />

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    {#if notice}
      <p class="notice" role="status">{notice}</p>
    {/if}

    <div class="body">
      <div class="list">
        {#if loading}
          {#if showSkeleton}
            <div class="list-skeleton" aria-hidden="true">
              <div class="skeleton skeleton-toolbar"></div>
              <div class="skeleton skeleton-row"></div>
              <div class="skeleton skeleton-row"></div>
              <div class="skeleton skeleton-row"></div>
            </div>
          {/if}
        {:else if notes.length === 0}
          <div class="empty">
            <p>노트가 없습니다.</p>
            <a class="primary" href={resolve('/(local)/notes/new')}>첫 노트 추가</a>
          </div>
        {:else}
          {#if isPhone}
            <NoteCardList
              rows={visible}
              {selected}
              timezone={settings?.timezone ?? 'UTC'}
              {now}
              allSelected={selectState === 'all'}
              someSelected={selectState === 'some'}
              scrollResetKey={filterResetKey}
              onToggle={toggle}
              onToggleAll={toggleAll}
              onActivate={openRow}
            />
          {:else}
            <NoteTable
              rows={visible}
              {selected}
              timezone={settings?.timezone ?? 'UTC'}
              {now}
              allSelected={selectState === 'all'}
              someSelected={selectState === 'some'}
              scrollResetKey={filterResetKey}
              onToggle={toggle}
              onToggleAll={toggleAll}
              onActivate={openRow}
              onEdit={editRow}
              onDelete={(id) => void askDeleteOne(id)}
            />
          {/if}
          <p class="count">{visible.length} / {items.length}개</p>
        {/if}
      </div>
    </div>

    {#if panelNoteId}
      <aside class="panel" aria-label="노트 편집">
        {#key panelNoteId}
          <NoteEditor
            noteId={panelNoteId}
            mode="panel"
            onDirtyChange={(dirty) => (panelDirty = dirty)}
            onSaved={() => load(false)}
            onClose={closePanel}
            onDeleted={() => {
              closePanel();
              void load(false);
            }}
          />
        {/key}
      </aside>
    {/if}

    <BulkActionBar
      selectedCount={selected.size}
      {busy}
      {deleteReady}
      onClear={() => (selected = new Set<string>())}
      onMoveDeck={() => openBulkDialog('deck')}
      onEditTags={() => openBulkDialog('tags')}
      onSuspend={() => setSuspended(true)}
      onReset={askReset}
      onDelete={() => askDelete()}
      onUnsuspend={() => setSuspended(false)}
      onEdit={editSelected}
    />
  {/if}
</div>

<NoteDeleteDialog
  open={singleDelete !== null}
  info={singleDelete?.info ?? null}
  onconfirm={confirmDeleteOne}
  oncancel={() => (singleDelete = null)}
/>

<ConfirmDialog
  open={confirmState !== null}
  title={confirmState?.title ?? ''}
  description={confirmState?.message ?? ''}
  confirmLabel={confirmState?.confirmLabel ?? '확인'}
  tone="danger"
  onconfirm={runConfirm}
  oncancel={() => (confirmState = null)}
/>

<ConfirmDialog
  open={pendingPanelId !== null}
  title="저장하지 않은 변경"
  description="저장하지 않은 변경 사항이 있습니다. 나가면 변경 내용이 사라집니다."
  confirmLabel="나가기"
  cancelLabel="취소"
  onconfirm={confirmPanelSwitch}
  oncancel={cancelPanelSwitch}
/>

<BulkActionDialog
  open={bulkDialog !== null}
  count={selected.size}
  decks={deckChoices}
  {busy}
  onapply={applyBulkDialog}
  oncancel={() => {
    if (!busy) bulkDialog = null;
  }}
/>

<style>
  .notes-screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
    width: min(100%, calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2));
    margin: 0 auto;
    padding: 42px var(--dims-page-pad-x) var(--dims-space-3);
    color: var(--dims-body);
  }

  .notes-screen.with-bulk {
    padding-bottom: 104px;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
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
  }

  h1 {
    margin: 0;
    font-size: var(--dims-text-26);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
    color: var(--dims-ink);
  }

  .primary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 650;
    text-decoration: none;
    white-space: nowrap;
  }

  .tabs {
    display: flex;
    gap: var(--dims-space-1);
    border-bottom: 1px solid var(--dims-line);
  }

  .tabs button {
    position: relative;
    min-height: 40px;
    padding: 0 12px;
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 650;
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
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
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
    margin: 10px 0 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .error {
    margin: 0;
    padding: var(--dims-space-1) 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .notice {
    margin: 0;
    padding: var(--dims-space-1) 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .empty {
    padding: var(--dims-space-4) 12px;
    text-align: center;
    color: var(--dims-ink-muted);
  }

  .list-skeleton {
    display: grid;
    gap: var(--dims-space-1);
    padding: var(--dims-space-1) 0;
  }

  .skeleton-toolbar {
    height: var(--dims-field-filter-h);
    border-radius: var(--dims-radius);
  }

  .skeleton-row {
    height: var(--dims-field-h);
    border-radius: var(--dims-radius);
  }

  .notes-screen.panel-layout .panel {
    display: block;
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(572px, 100vw);
    max-width: 100%;
    overflow-y: auto;
    background: var(--dims-paper);
    border-left: 1px solid var(--dims-line);
    box-shadow: var(--dims-shadow-panel);
    z-index: 35;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .notes-screen {
      padding: 32px var(--dims-space-3) var(--dims-space-3);
    }
  }

  @media (max-width: 767px) {
    .notes-screen {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
      gap: 12px;
    }

    .notes-screen.with-bulk {
      padding-bottom: calc(184px + env(safe-area-inset-bottom));
    }

    h1 {
      font-size: var(--dims-text-22);
      line-height: var(--dims-leading-snug);
    }

    .tabs button {
      min-height: 36px;
      padding: 0 var(--dims-space-1);
    }

    .empty .primary {
      margin-top: var(--dims-space-1);
    }
  }

  :global(html[data-device='phone']) .notes-screen {
    padding: var(--dims-space-2);
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
    gap: 12px;
  }

  :global(html[data-device='phone']) .notes-screen.with-bulk {
    padding-bottom: calc(184px + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) h1 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
  }

  :global(html[data-device='phone']) .tabs button {
    min-height: 36px;
    padding: 0 var(--dims-space-1);
  }

  :global(html[data-device='phone']) .empty .primary {
    margin-top: var(--dims-space-1);
  }
</style>
