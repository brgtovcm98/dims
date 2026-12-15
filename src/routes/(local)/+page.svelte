<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { resolve } from '$app/paths';
  import Button from '#lib/ui/components/Button.svelte';
  import Icon from '#lib/ui/components/Icon.svelte';
  import AlertBanner from '#lib/ui/components/AlertBanner.svelte';
  import EmptyState from '#lib/ui/components/EmptyState.svelte';
  import DeckDialog from '#lib/ui/components/DeckDialog.svelte';
  import ConfirmDialog from '#lib/ui/components/ConfirmDialog.svelte';
  import TextField from '#lib/ui/components/TextField.svelte';
  import { homeState, type DeckSummary } from '#lib/ui/state/home.svelte.js';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import { deleteDeckLocally } from '#lib/client/write/actions/delete.js';
  import { formatPercent, formatStudyTime } from '#lib/ui/format.js';
  import type { DeckRow } from '#lib/client/index.js';

  let expanded = $state<Record<string, boolean>>({});
  let showSkeleton = $state(false);
  let deckDialogOpen = $state(false);
  let editingDeck = $state<DeckRow | null>(null);
  let deleteTarget = $state<DeckSummary | null>(null);
  let deleteCounts = $state<{ notes: number; cards: number } | null>(null);
  let deleting = $state(false);
  let groupRenameOpen = $state(false);
  let groupRenameFrom = $state('');
  let groupRenameTo = $state('');

  const groups = $derived(homeState.groups);
  const groupNames = $derived(groups.map((group) => group.name));

  onMount(() => {
    const timer = window.setTimeout(() => (showSkeleton = true), 300);
    homeState.start();
    return () => {
      window.clearTimeout(timer);
      homeState.stop();
    };
  });

  onDestroy(() => homeState.stop());

  function toggleGroup(name: string): void {
    expanded = { ...expanded, [name]: !expanded[name] };
  }

  async function openEditDeck(deck: DeckSummary): Promise<void> {
    const row = await getRuntime().db.deck.get(deck.id);
    editingDeck = row ?? null;
    deckDialogOpen = true;
  }

  async function openDelete(deck: DeckSummary): Promise<void> {
    deleteTarget = deck;
    deleteCounts = null;
    const db = getRuntime().db;
    // The card store has no plain deck_id index, so load cards through their notes.
    const notes = (await db.note.where('deck_id').equals(deck.id).toArray()).filter(
      (note) => note.deleted_at === null
    );
    const cards = await db.card
      .where('note_id')
      .anyOf(notes.map((note) => note.id))
      .toArray();
    if (deleteTarget?.id !== deck.id) return;
    deleteCounts = {
      notes: notes.length,
      cards: cards.filter((card) => card.deleted_at === null).length
    };
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget) return;
    deleting = true;
    try {
      // F 1·3절: deck management is an offline-capable local write. The
      // tombstone plus one `delete deck` outbox op go through the single
      // write path, exactly like every other screen write.
      await deleteDeckLocally(getRuntime().store, { deckId: deleteTarget.id });
      app.toast('덱을 삭제했습니다.');
      deleteTarget = null;
      await getRuntime().engine.request('manual');
      await homeState.reload();
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '덱을 삭제하지 못했습니다.');
    } finally {
      deleting = false;
    }
  }

  function openGroupRename(name: string): void {
    groupRenameFrom = name;
    groupRenameTo = name;
    groupRenameOpen = true;
  }

  async function saveGroupRename(): Promise<void> {
    if (!groupRenameTo.trim()) return;
    try {
      await homeState.renameGroup(groupRenameFrom, groupRenameTo.trim());
      groupRenameOpen = false;
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '그룹 이름을 바꾸지 못했습니다.');
    }
  }
</script>

<svelte:head>
  <title>홈 · Dims</title>
</svelte:head>

<div class="dims-page">
  <header class="dims-page-header">
    <div>
      <p class="muted eyebrow">오늘의 학습</p>
      <h1>무엇을 공부할까요?</h1>
    </div>
    <Button
      variant="primary"
      onclick={() => {
        editingDeck = null;
        deckDialogOpen = true;
      }}
    >
      <Icon name="plus" /> 덱 만들기
    </Button>
  </header>

  {#if showSkeleton && homeState.loading && !homeState.loadedAt}
    <div class="summary" aria-hidden="true">
      {#each [1, 2, 3] as item (item)}
        <div class="summary-card skeleton"></div>
      {/each}
    </div>
    <div class="skeleton list-skeleton"></div>
  {:else if homeState.error}
    <AlertBanner tone="alert" title="홈을 불러오지 못했습니다">
      {homeState.error}
    </AlertBanner>
  {:else}
    <section class="summary" aria-label="오늘 요약">
      <div class="summary-card">
        <span class="summary-label">학습한 카드</span>
        <strong class="summary-value">{homeState.today.reviewed}</strong>
        <span class="muted small">오늘</span>
      </div>
      <div class="summary-card">
        <span class="summary-label">학습 시간</span>
        <strong class="summary-value">{formatStudyTime(homeState.today.studyMs)}</strong>
        <span class="muted small">답한 시간 합계</span>
      </div>
      <div class="summary-card">
        <span class="summary-label">최근 30일 기억률</span>
        <strong class="summary-value">{formatPercent(homeState.today.retention)}</strong>
        <span class="muted small">복습 평가 기준</span>
      </div>
    </section>

    {#if homeState.limitWarning}
      <AlertBanner tone="warning" title="복습이 밀려 있습니다">
        신규 카드를 잠시 멈추고 복습을 먼저 끝내세요.
        {#snippet action()}
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- t3g route -->
          <a class="link" href="/settings">설정으로</a>
        {/snippet}
      </AlertBanner>
    {/if}

    {#if homeState.decks.length === 0}
      <div class="dims-card">
        <EmptyState
          title="아직 만든 덱이 없습니다"
          description="새 덱을 만들어 학습을 시작하거나, 기존 CSV/TSV 파일로 노트를 한꺼번에 가져올 수 있습니다."
        >
          {#snippet action()}
            <Button
              variant="primary"
              onclick={() => {
                editingDeck = null;
                deckDialogOpen = true;
              }}
            >
              덱 만들기
            </Button>
            <a class="secondary-link" href={resolve('/(online)/import')}>CSV 임포트</a>
          {/snippet}
        </EmptyState>
      </div>
    {:else}
      <div class="deck-list">
        {#each groups as group (group.name)}
          <section class="group">
            <div class="group-header">
              <button
                type="button"
                class="group-toggle"
                aria-expanded={expanded[group.name] ?? true}
                onclick={() => toggleGroup(group.name)}
              >
                <span class="chevron" class:open={expanded[group.name] ?? true}>
                  <Icon name="chevron" />
                </span>
                <h2>{group.name}</h2>
                <span class="muted small">{group.decks.length}개 덱</span>
              </button>
              <div class="group-counts">
                <span class="count new">신규 {group.newCount}</span>
                <span class="count learning">학습 {group.learningCount}</span>
                <span class="count review">복습 {group.reviewCount}</span>
              </div>
              <!-- eslint-disable svelte/no-navigation-without-resolve -- query string -->
              <a
                class="study-link"
                href={resolve('/(local)/study/group') + `?name=${encodeURIComponent(group.name)}`}
              >
                그룹 학습
              </a>
              <!-- eslint-enable svelte/no-navigation-without-resolve -->
              <button
                type="button"
                class="icon-button"
                aria-label={`${group.name} 그룹 이름 변경`}
                onclick={() => openGroupRename(group.name)}
              >
                <Icon name="pencil" />
              </button>
            </div>

            {#if expanded[group.name] ?? true}
              <ul class="decks">
                {#each group.decks as deck (deck.id)}
                  <li class="deck-row">
                    <a
                      class="deck-link"
                      href={resolve('/(local)/study/[deckId]', { deckId: deck.id })}
                    >
                      <span class="deck-name">{deck.name}</span>
                      {#if deck.description}<span class="muted small">{deck.description}</span>{/if}
                    </a>
                    <div class="deck-counts">
                      {#if deck.done}
                        <span class="done"><Icon name="check" /> 완료</span>
                      {:else}
                        <span class="count new">신규 {deck.newCount}</span>
                        <span class="count learning">학습 {deck.learningCount}</span>
                        <span class="count review">복습 {deck.reviewCount}</span>
                      {/if}
                    </div>
                    <details class="deck-menu">
                      <summary aria-label={`${deck.name} 덱 메뉴`}><Icon name="more" /></summary>
                      <div class="menu-pop">
                        <button type="button" onclick={() => void openEditDeck(deck)}>
                          덱 수정
                        </button>
                        <button type="button" class="danger" onclick={() => void openDelete(deck)}>
                          덱 삭제
                        </button>
                      </div>
                    </details>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/each}

        {#if homeState.ungrouped.length > 0}
          <section class="group">
            <div class="group-header plain">
              <h2>최상위 덱</h2>
              <div class="group-counts">
                <span class="count new">
                  신규 {homeState.ungrouped.reduce((sum, deck) => sum + deck.newCount, 0)}
                </span>
                <span class="count learning">
                  학습 {homeState.ungrouped.reduce((sum, deck) => sum + deck.learningCount, 0)}
                </span>
                <span class="count review">
                  복습 {homeState.ungrouped.reduce((sum, deck) => sum + deck.reviewCount, 0)}
                </span>
              </div>
            </div>
            <ul class="decks">
              {#each homeState.ungrouped as deck (deck.id)}
                <li class="deck-row">
                  <a
                    class="deck-link"
                    href={resolve('/(local)/study/[deckId]', { deckId: deck.id })}
                  >
                    <span class="deck-name">{deck.name}</span>
                  </a>
                  <div class="deck-counts">
                    {#if deck.done}
                      <span class="done"><Icon name="check" /> 완료</span>
                    {:else}
                      <span class="count new">신규 {deck.newCount}</span>
                      <span class="count learning">학습 {deck.learningCount}</span>
                      <span class="count review">복습 {deck.reviewCount}</span>
                    {/if}
                  </div>
                  <details class="deck-menu">
                    <summary aria-label={`${deck.name} 덱 메뉴`}><Icon name="more" /></summary>
                    <div class="menu-pop">
                      <button type="button" onclick={() => void openEditDeck(deck)}>덱 수정</button>
                      <button type="button" class="danger" onclick={() => void openDelete(deck)}>
                        덱 삭제
                      </button>
                    </div>
                  </details>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<DeckDialog
  open={deckDialogOpen}
  deck={editingDeck}
  groups={groupNames}
  onclose={() => (deckDialogOpen = false)}
  onsaved={() => void homeState.reload()}
/>

<ConfirmDialog
  open={deleteTarget !== null}
  title="덱을 삭제할까요?"
  description="덱과 포함된 노트·카드가 삭제됩니다. 삭제는 되돌릴 수 없습니다."
  confirmLabel="덱 삭제"
  tone="danger"
  busy={deleting}
  onconfirm={confirmDelete}
  oncancel={() => (deleteTarget = null)}
>
  {#if deleteTarget && deleteCounts}
    <p class="muted small">
      {deleteTarget.name} · 노트 {deleteCounts.notes}개 · 카드 {deleteCounts.cards}장
    </p>
  {/if}
</ConfirmDialog>

<ConfirmDialog
  open={groupRenameOpen}
  title="그룹 이름 변경"
  confirmLabel="저장"
  onconfirm={saveGroupRename}
  oncancel={() => (groupRenameOpen = false)}
>
  <TextField label="새 그룹 이름" bind:value={groupRenameTo} maxlength={80} />
</ConfirmDialog>

<style>
  .eyebrow {
    font-size: var(--dims-text-xs);
    font-weight: 650;
  }

  .summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--dims-space-2);
    margin-bottom: var(--dims-space-3);
  }

  .summary-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: var(--dims-space-2);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    min-height: 96px;
  }

  .summary-label {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .summary-value {
    font-size: var(--dims-text-hero);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .deck-list {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-3);
  }

  .group {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    overflow: hidden;
  }

  .group-header {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    min-height: 56px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--dims-border);
    background: var(--dims-soft);
    flex-wrap: wrap;
  }

  .group-header.plain {
    border-bottom: 1px solid var(--dims-border);
  }

  .group-toggle {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    border: 0;
    background: transparent;
    padding: 4px;
    min-width: 0;
  }

  .group-toggle h2 {
    font-size: var(--dims-text-md);
  }

  .chevron {
    display: inline-flex;
    transition: transform 120ms ease;
    color: var(--dims-ink-muted);
  }

  .chevron.open {
    transform: rotate(180deg);
  }

  .group-counts,
  .deck-counts {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    margin-left: auto;
    font-size: var(--dims-text-xs);
    font-variant-numeric: tabular-nums;
    flex-wrap: wrap;
  }

  .count.new {
    color: var(--dims-ink);
  }

  .count.learning {
    color: var(--dims-learning);
  }

  .count.review {
    color: var(--dims-review);
  }

  .study-link {
    font-size: var(--dims-text-xs);
    font-weight: 650;
    color: var(--dims-review);
    padding: 6px 8px;
    border-radius: var(--dims-radius-sm);
  }

  .study-link:hover {
    background: var(--dims-surface-success);
  }

  .icon-button {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .icon-button:hover {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .deck-menu {
    position: relative;
  }

  .deck-menu summary {
    list-style: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .deck-menu summary::-webkit-details-marker {
    display: none;
  }

  .deck-menu summary:hover {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: 38px;
    z-index: 20;
    min-width: 120px;
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
  }

  .menu-pop button {
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    text-align: left;
    padding: 8px 10px;
    border-radius: var(--dims-radius-sm);
    font-size: var(--dims-text-sm);
  }

  .menu-pop button:hover {
    background: var(--dims-soft);
  }

  .menu-pop button.danger {
    color: var(--dims-danger);
  }

  .decks {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .deck-row {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    min-height: 60px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--dims-border);
  }

  .deck-row:last-child {
    border-bottom: 0;
  }

  .deck-link {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .deck-name {
    font-weight: 650;
  }

  .done {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
    font-weight: 650;
  }

  .link {
    font-weight: 650;
    text-decoration: underline;
  }

  .secondary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .secondary-link:hover {
    background: var(--dims-soft);
  }

  .list-skeleton {
    height: 240px;
  }

  @media (max-width: 767px) {
    .summary {
      gap: var(--dims-space-1);
    }

    .summary-card {
      padding: 12px;
      min-height: 84px;
    }

    .summary-value {
      font-size: var(--dims-text-xl);
    }

    .group-header {
      gap: var(--dims-space-1);
    }

    .group-counts {
      order: 3;
      width: 100%;
      margin-left: 28px;
    }

    .deck-counts {
      gap: 6px;
    }
  }

  @media (max-width: 359px) {
    .summary {
      grid-template-columns: 1fr;
    }
  }
</style>
