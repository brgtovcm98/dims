<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { resolve } from '$app/paths';
  import Button from '#lib/ui/components/Button.svelte';
  import Icon from '#lib/ui/components/Icon.svelte';
  import AlertBanner from '#lib/ui/components/AlertBanner.svelte';
  import EmptyState from '#lib/ui/components/EmptyState.svelte';
  import DeckDialog from '#lib/ui/components/DeckDialog.svelte';
  import ConfirmDialog from '#lib/ui/components/ConfirmDialog.svelte';
  import DeckDeleteDialog from '#lib/ui/components/DeckDeleteDialog.svelte';
  import DeckTable from '#lib/ui/components/DeckTable.svelte';
  import TextField from '#lib/ui/components/TextField.svelte';
  import { homeState, type DeckSummary } from '#lib/ui/state/home.svelte.js';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import { deleteDeckLocally } from '#lib/client/write/actions/delete.js';
  import { formatPercent, formatStudyTime } from '#lib/ui/format.js';
  import type { DeckRow } from '#lib/client/index.js';

  let showSkeleton = $state(false);
  let deckDialogOpen = $state(false);
  let editingDeck = $state<DeckRow | null>(null);
  let deleteTarget = $state<DeckSummary | null>(null);
  let deleteCounts = $state<{ notes: number; cards: number } | null>(null);
  let deleting = $state(false);
  let groupRenameOpen = $state(false);
  let groupRenameFrom = $state('');
  let groupRenameTo = $state('');

  const groupNames = $derived(homeState.groups.map((group) => group.name));
  const studyTime = $derived(formatStudyTime(homeState.today.studyMs));
  const retention = $derived(formatPercent(homeState.today.retention));

  onMount(() => {
    const timer = window.setTimeout(() => (showSkeleton = true), 300);
    homeState.start();
    return () => {
      window.clearTimeout(timer);
      homeState.stop();
    };
  });

  onDestroy(() => homeState.stop());

  function openCreateDeck(): void {
    editingDeck = null;
    deckDialogOpen = true;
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
      deleteCounts = null;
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

<div class="home-page">
  {#if showSkeleton && homeState.loading && !homeState.loadedAt}
    <div class="today-card skeleton-card skeleton" aria-hidden="true"></div>
    <div class="section-head" aria-hidden="true">
      <span class="skeleton title-skeleton"></span>
      <span class="skeleton button-skeleton"></span>
    </div>
    <div class="skeleton list-skeleton" aria-hidden="true"></div>
  {:else if homeState.error}
    <AlertBanner tone="alert" title="홈을 불러오지 못했습니다">
      {homeState.error}
    </AlertBanner>
  {:else}
    <section class="today-card" aria-labelledby="today-title">
      <div class="today-head">
        <h1 id="today-title">오늘의 학습</h1>
        <p class="today-date">
          <span class="date-full">{homeState.todayDateLabel}</span>
          <span class="date-compact">{homeState.todayDateLabelCompact}</span>
        </p>
      </div>
      <div class="metric">
        <span class="metric-label"><Icon name="layers" size={17} /> <span>학습한 카드</span></span>
        <p class="metric-value">
          <strong>{homeState.today.reviewed}</strong><span class="unit">장</span>
        </p>
      </div>
      <div class="metric">
        <span class="metric-label"><Icon name="clock" size={17} /> <span>학습 시간</span></span>
        <p class="metric-value time"><strong>{studyTime}</strong></p>
      </div>
      <div class="metric">
        <span class="metric-label"><Icon name="target" size={17} /> <span>30일 기억률</span></span>
        <p class="metric-value"><strong>{retention}</strong></p>
      </div>
    </section>

    <section class="deck-section" aria-labelledby="my-decks-title">
      <div class="section-head">
        <h2 id="my-decks-title">내 덱</h2>
        <Button variant="primary" onclick={openCreateDeck}>
          <Icon name="plus" /> 덱 만들기
        </Button>
      </div>

      {#if homeState.decks.length === 0}
        <div class="empty-card">
          <EmptyState
            icon="folder"
            title="아직 만든 덱이 없습니다"
            description="새 덱을 만들어 학습을 시작하거나, 기존 CSV/TSV 파일로 노트를 한꺼번에 가져올 수 있습니다."
          >
            {#snippet action()}
              <Button variant="primary" onclick={openCreateDeck}>
                <Icon name="plus" /> 덱 만들기
              </Button>
              <a class="secondary-link" href={resolve('/(online)/import')}>CSV 임포트</a>
            {/snippet}
          </EmptyState>
        </div>
      {:else}
        <DeckTable
          groups={homeState.groups}
          ungrouped={homeState.ungrouped}
          onedit={(deck) => void openEditDeck(deck)}
          ondelete={(deck) => void openDelete(deck)}
          onrename={openGroupRename}
        />
      {/if}
    </section>
  {/if}
</div>

<DeckDialog
  open={deckDialogOpen}
  deck={editingDeck}
  groups={groupNames}
  onclose={() => (deckDialogOpen = false)}
  onsaved={() => void homeState.reload()}
/>

<DeckDeleteDialog
  open={deleteTarget !== null}
  deckName={deleteTarget?.name ?? ''}
  groupName={deleteTarget?.groupName ?? null}
  counts={deleteCounts}
  busy={deleting}
  onconfirm={confirmDelete}
  oncancel={() => {
    deleteTarget = null;
    deleteCounts = null;
  }}
/>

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
  .home-page {
    width: 100%;
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
    margin: 0 auto;
    padding: 44px var(--dims-page-pad-x) var(--dims-space-4);
  }

  .today-card {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr);
    min-height: 128px;
    margin-bottom: var(--dims-space-4);
    background: var(--dims-tint);
    border-radius: var(--dims-radius-summary);
  }

  .today-head {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 14px;
    padding: 28px var(--dims-space-4);
    min-width: 0;
  }

  .today-head h1 {
    font-size: var(--dims-text-26);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
  }

  .today-date {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
  }

  .date-compact {
    display: none;
  }

  .metric {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--dims-space-1);
    min-width: 0;
    padding: 20px var(--dims-space-4);
  }

  .metric::before {
    content: '';
    position: absolute;
    left: 0;
    top: 33px;
    width: 1px;
    height: 62px;
    background: var(--dims-border-control);
  }

  .metric-label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: var(--dims-body);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.5;
  }

  .metric-label :global(svg) {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .metric-value {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin: 0;
    min-width: 0;
  }

  .metric-value strong {
    font-size: var(--dims-text-28);
    line-height: var(--dims-leading-metric);
    font-weight: var(--dims-font-weight-bold);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .unit {
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: var(--dims-font-weight-medium);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-height: 40px;
    margin-bottom: 20px;
  }

  .section-head h2 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
    font-weight: var(--dims-font-weight-bold);
  }

  .empty-card {
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
  }

  :global(.empty-card .action .btn) {
    min-width: 102px;
  }

  .empty-card .secondary-link {
    min-width: 105px;
  }

  .secondary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-button-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
  }

  .secondary-link:hover {
    background: var(--dims-soft);
  }

  .skeleton-card {
    background: var(--dims-soft);
  }

  .title-skeleton {
    display: inline-block;
    width: 72px;
    height: 24px;
  }

  .button-skeleton {
    display: inline-block;
    width: 116px;
    height: 40px;
  }

  .list-skeleton {
    height: 240px;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .home-page {
      padding: var(--dims-space-4) var(--dims-space-3) var(--dims-space-4);
    }

    .today-card {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .today-head {
      padding: var(--dims-space-3) var(--dims-space-4);
    }

    .metric {
      padding: var(--dims-space-3) var(--dims-space-4);
      border-left: 1px solid var(--dims-line);
    }

    .metric::before {
      display: none;
    }

    .today-head + .metric + .metric {
      border-left: 0;
      border-top: 1px solid var(--dims-line);
    }

    .metric:last-child {
      border-top: 1px solid var(--dims-line);
    }
  }

  @media (max-width: 767px) {
    .home-page {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
    }

    .today-card {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      min-height: 134px;
      margin-bottom: var(--dims-space-2);
    }

    .today-head {
      grid-column: 1 / -1;
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: var(--dims-space-1);
      padding: 15px 18px 10px;
    }

    .today-head h1 {
      font-size: var(--dims-text-22);
      line-height: var(--dims-leading-snug);
    }

    .today-date {
      font-size: var(--dims-text-xs);
      white-space: nowrap;
    }

    .date-full {
      display: none;
    }

    .date-compact {
      display: inline;
    }

    .metric {
      gap: 6px;
      padding: 10px 10px var(--dims-space-2);
    }

    .metric::before {
      display: none;
    }

    .today-head + .metric {
      border-left: 0;
    }

    .metric + .metric {
      border-left: 1px solid var(--dims-line);
    }

    .metric-label {
      gap: 5px;
      font-size: var(--dims-text-xs);
      white-space: nowrap;
    }

    .metric-label :global(svg) {
      width: 14px;
      height: 14px;
    }

    .metric-value strong {
      font-size: var(--dims-text-xl);
    }

    .metric-value.time strong {
      font-size: var(--dims-text-lg);
    }

    .unit {
      font-size: var(--dims-text-sm);
    }

    .section-head {
      min-height: 40px;
      margin-bottom: var(--dims-space-2);
    }

    .section-head h2 {
      font-size: var(--dims-text-lg);
    }

    .section-head :global(.btn) {
      min-height: var(--dims-field-h);
    }

    .secondary-link {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .home-page {
    padding: var(--dims-space-2);
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) .today-card {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    min-height: 134px;
    margin-bottom: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .today-head {
    grid-column: 1 / -1;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding: 15px 18px 10px;
  }

  :global(html[data-device='phone']) .today-head h1 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
  }

  :global(html[data-device='phone']) .today-date {
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .date-full {
    display: none;
  }

  :global(html[data-device='phone']) .date-compact {
    display: inline;
  }

  :global(html[data-device='phone']) .metric {
    gap: 6px;
    padding: 10px 10px var(--dims-space-2);
  }

  :global(html[data-device='phone']) .metric::before {
    display: none;
  }

  :global(html[data-device='phone']) .today-head + .metric {
    border-left: 0;
  }

  :global(html[data-device='phone']) .metric + .metric {
    border-left: 1px solid var(--dims-line);
  }

  :global(html[data-device='phone']) .metric-label {
    gap: 5px;
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .metric-label :global(svg) {
    width: 14px;
    height: 14px;
  }

  :global(html[data-device='phone']) .metric-value strong {
    font-size: var(--dims-text-xl);
  }

  :global(html[data-device='phone']) .metric-value.time strong {
    font-size: var(--dims-text-lg);
  }

  :global(html[data-device='phone']) .unit {
    font-size: var(--dims-text-sm);
  }

  :global(html[data-device='phone']) .section-head {
    min-height: 40px;
    margin-bottom: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .section-head h2 {
    font-size: var(--dims-text-lg);
  }

  :global(html[data-device='phone']) .section-head :global(.btn) {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .secondary-link {
    min-height: var(--dims-field-h);
  }

  @media (max-width: 359px) {
    .metric-label {
      white-space: normal;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    :global(html[data-device='phone']) .home-page {
      display: grid;
      grid-template-columns: 240px minmax(0, 1fr);
      align-items: start;
      gap: var(--dims-space-3);
      padding: var(--dims-space-2);
      padding-bottom: calc(68px + env(safe-area-inset-bottom));
    }

    :global(html[data-device='phone']) .today-card {
      display: flex;
      flex-direction: column;
      grid-template-columns: none;
      min-height: 0;
      margin-bottom: 0;
    }

    :global(html[data-device='phone']) .today-head {
      flex-direction: column;
      align-items: flex-start;
      justify-content: center;
      gap: 2px;
      padding: var(--dims-space-2) 12px;
    }

    :global(html[data-device='phone']) .metric {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: var(--dims-space-1);
      padding: 8px 12px;
      border-left: 0;
      border-top: 1px solid var(--dims-line);
    }

    :global(html[data-device='phone']) .metric + .metric {
      border-left: 0;
    }

    :global(html[data-device='phone']) .metric-label {
      font-size: var(--dims-text-xs);
      white-space: nowrap;
    }

    :global(html[data-device='phone']) .metric-value strong {
      font-size: var(--dims-text-lg);
    }

    :global(html[data-device='phone']) .metric-value.time strong {
      font-size: var(--dims-text-md);
    }

    :global(html[data-device='phone']) .deck-section {
      min-width: 0;
    }

    :global(html[data-device='phone']) .section-head {
      margin-bottom: var(--dims-space-1);
    }
  }
</style>
