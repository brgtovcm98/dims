<script lang="ts">
  import { resolve } from '$app/paths';
  import { formatDue, statusLabel, type NoteListItem } from './model.js';
  import {
    buildVirtualPlan,
    computeVirtualWindow,
    NOTE_CARD_GAP,
    NOTE_CARD_HEIGHT,
    NOTE_CARD_ROW_HEIGHT,
    NOTE_LIST_OVERSCAN
  } from './virtual.js';

  let {
    rows,
    selected = new Set<string>(),
    timezone,
    now,
    allSelected = false,
    someSelected = false,
    scrollResetKey = '',
    onToggle,
    onToggleAll,
    onActivate
  }: {
    rows: NoteListItem[];
    selected?: ReadonlySet<string>;
    timezone: string;
    now: number;
    allSelected?: boolean;
    someSelected?: boolean;
    scrollResetKey?: string;
    onToggle?: (id: string) => void;
    onToggleAll?: () => void;
    onActivate?: (id: string, event: MouseEvent) => void;
  } = $props();

  let scrollerEl = $state<HTMLDivElement>();
  let selectAllEl = $state<HTMLInputElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(NOTE_CARD_ROW_HEIGHT * 4);

  let virtualWindow = $derived(
    computeVirtualWindow({
      total: rows.length,
      scrollTop,
      viewportHeight,
      rowHeight: NOTE_CARD_ROW_HEIGHT,
      overscan: NOTE_LIST_OVERSCAN
    })
  );
  let plan = $derived(buildVirtualPlan(virtualWindow, null, rows.length, NOTE_CARD_ROW_HEIGHT));

  $effect(() => {
    const el = scrollerEl;
    if (!el) return;
    const measure = () => {
      const height = el.clientHeight;
      viewportHeight = height > 0 ? height : NOTE_CARD_ROW_HEIGHT * 4;
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });

  $effect(() => {
    void scrollResetKey;
    scrollTop = 0;
    if (scrollerEl) scrollerEl.scrollTop = 0;
  });

  $effect(() => {
    if (selectAllEl) selectAllEl.indeterminate = !allSelected && someSelected;
  });

  function handleScroll(): void {
    if (scrollerEl) scrollTop = scrollerEl.scrollTop;
  }
</script>

<div class="card-toolbar">
  <label class="select-all">
    <input
      bind:this={selectAllEl}
      type="checkbox"
      aria-label="전체 선택"
      checked={allSelected}
      onchange={() => onToggleAll?.()}
    />
    <span>전체 선택</span>
  </label>
</div>

<div class="card-scroller" bind:this={scrollerEl} onscroll={handleScroll}>
  <ul
    class="card-list"
    aria-label="노트 목록"
    style:--note-card-height={`${NOTE_CARD_HEIGHT}px`}
    style:--note-card-gap={`${NOTE_CARD_GAP}px`}
  >
    {#if rows.length === 0}
      <li class="note-card empty">조건에 맞는 노트가 없습니다.</li>
    {:else}
      {#each plan.slices as slice, sliceIndex (sliceIndex)}
        {#if slice.padBefore > 0}
          <li class="card-spacer" aria-hidden="true" style:height={`${slice.padBefore}px`}></li>
        {/if}
        {#each rows.slice(slice.start, slice.end) as row, offset (row.id)}
          <li
            class="note-card"
            class:selected={selected.has(row.id)}
            data-note-card
            data-row-index={slice.start + offset}
          >
            <div class="card-top">
              <input
                type="checkbox"
                aria-label={`${row.sortText} 선택`}
                checked={selected.has(row.id)}
                onchange={() => onToggle?.(row.id)}
              />
              <a
                class="card-title"
                href={resolve('/(local)/notes/[id]', { id: row.id })}
                onclick={(event) => onActivate?.(row.id, event)}
              >
                {row.sortText || '(빈 노트)'}
              </a>
              <span class="status-badge status-{row.status}">
                <span class="status-dot" aria-hidden="true"></span>
                {statusLabel(row.status)}
              </span>
            </div>
            <p class="card-subtitle">{row.subtitle || '\u00a0'}</p>
            <p class="card-chips">
              {#if row.leech}<span class="chip leech">거머리</span>{/if}
              {#if row.suspended}<span class="chip suspended">보류</span>{/if}
            </p>
            <div class="card-meta">
              <span class="card-deck">{row.deckLabel}</span>
              <span class="card-due">다음 복습: {formatDue(row.nextDueAt, now, timezone)}</span>
            </div>
          </li>
        {/each}
      {/each}
      {#if plan.padAfter > 0}
        <li class="card-spacer" aria-hidden="true" style:height={`${plan.padAfter}px`}></li>
      {/if}
    {/if}
  </ul>
</div>

<style>
  .card-toolbar {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0 4px;
  }

  .select-all {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    cursor: pointer;
  }

  .select-all input {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--dims-ink);
  }

  .card-scroller {
    height: clamp(220px, calc(100vh - 360px), 640px);
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    contain: paint;
  }

  .card-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
    max-width: 100%;
  }

  .card-spacer {
    flex: 0 0 auto;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
  }

  .note-card {
    flex: 0 0 auto;
    display: grid;
    grid-template-rows: 24px 18px 21px 18px;
    gap: 5px;
    height: var(--note-card-height, 122px);
    margin: 0 0 var(--note-card-gap, 10px);
    min-width: 0;
    max-width: 100%;
    padding: 12px 15px;
    box-sizing: border-box;
    overflow: hidden;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
    color: var(--dims-body);
  }

  .note-card.selected {
    border-color: var(--dims-border-strong);
    background: var(--dims-active);
  }

  .note-card.empty {
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--dims-ink-muted);
  }

  .card-top {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
    height: 24px;
  }

  .card-top input {
    width: 18px;
    height: 18px;
    margin: 0;
    flex: 0 0 auto;
    accent-color: var(--dims-ink);
  }

  .card-title {
    flex: 1 1 auto;
    min-width: 0;
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 650;
    line-height: 1.35;
    text-decoration: none;
  }

  .card-title:hover,
  .card-title:focus-visible {
    text-decoration: underline;
  }

  .status-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: 0 0 auto;
    min-height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .status-badge.status-active {
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .status-badge.status-draft {
    background: var(--dims-soft);
    color: var(--dims-body);
  }

  .status-badge.status-pending_delete {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .status-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }

  .card-subtitle {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    line-height: 18px;
  }

  .card-chips {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 21px;
    margin: 0;
    overflow: hidden;
  }

  .chip {
    display: inline-block;
    padding: 2px var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    line-height: 1.4;
  }

  .chip.leech {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .chip.suspended {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    min-width: 0;
    height: 18px;
  }

  .card-deck {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-due {
    flex: 0 0 auto;
    white-space: nowrap;
  }
</style>
