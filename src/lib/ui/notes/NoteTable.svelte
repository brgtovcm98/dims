<script lang="ts">
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { formatDue, statusLabel, type NoteListItem } from './model.js';
  import {
    buildVirtualPlan,
    computeVirtualWindow,
    isRowNavigationKey,
    nextRowIndex,
    NOTE_LIST_OVERSCAN,
    NOTE_TABLE_ROW_HEIGHT,
    pageSizeForViewport,
    scrollTopForRow
  } from './virtual.js';
  import Icon from '../components/Icon.svelte';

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
    onActivate,
    onEdit,
    onDelete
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
    onEdit?: (id: string) => void;
    onDelete?: (id: string) => void;
  } = $props();

  const FALLBACK_VIEWPORT_ROWS = 7;

  let scrollerEl = $state<HTMLDivElement>();
  let selectAllEl = $state<HTMLInputElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(NOTE_TABLE_ROW_HEIGHT * FALLBACK_VIEWPORT_ROWS);
  let focusedIndex = $state<number | null>(null);
  let menuUpId = $state<string | null>(null);

  let virtualWindow = $derived(
    computeVirtualWindow({
      total: rows.length,
      scrollTop,
      viewportHeight,
      rowHeight: NOTE_TABLE_ROW_HEIGHT,
      overscan: NOTE_LIST_OVERSCAN
    })
  );
  let effectiveFocused = $derived(
    focusedIndex !== null && focusedIndex >= 0 && focusedIndex < rows.length ? focusedIndex : null
  );
  let plan = $derived(
    buildVirtualPlan(virtualWindow, effectiveFocused, rows.length, NOTE_TABLE_ROW_HEIGHT)
  );
  let tabbableIndex = $derived(effectiveFocused ?? 0);

  $effect(() => {
    const el = scrollerEl;
    if (!el) return;
    const measure = () => {
      const height = el.clientHeight;
      viewportHeight = height > 0 ? height : NOTE_TABLE_ROW_HEIGHT * FALLBACK_VIEWPORT_ROWS;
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
    focusedIndex = null;
    scrollTop = 0;
    if (scrollerEl) scrollerEl.scrollTop = 0;
  });

  $effect(() => {
    if (selectAllEl) selectAllEl.indeterminate = !allSelected && someSelected;
  });

  function handleScroll(): void {
    const el = scrollerEl;
    if (!el) return;
    const pinned = effectiveFocused;
    const hadFocus = pinned !== null && el.contains(document.activeElement);
    scrollTop = el.scrollTop;
    if (hadFocus) {
      void tick().then(() => {
        if (el.contains(document.activeElement)) return;
        const rowEl = el.querySelector<HTMLElement>(`tr[data-row-index="${pinned}"]`);
        rowEl?.focus({ preventScroll: true });
      });
    }
  }

  function focusRow(index: number): void {
    focusedIndex = index;
    const el = scrollerEl;
    if (el) {
      const nextScroll = scrollTopForRow(
        index,
        el.scrollTop,
        viewportHeight,
        NOTE_TABLE_ROW_HEIGHT
      );
      if (nextScroll !== el.scrollTop) {
        el.scrollTop = nextScroll;
        scrollTop = nextScroll;
      }
    }
    void tick().then(() => {
      const rowEl = scrollerEl?.querySelector<HTMLElement>(`tr[data-row-index="${index}"]`);
      rowEl?.focus({ preventScroll: true });
    });
  }

  function handleRowKeydown(event: KeyboardEvent, index: number): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!isRowNavigationKey(event.key)) return;
    event.preventDefault();
    const next = nextRowIndex(
      index,
      event.key,
      rows.length,
      pageSizeForViewport(viewportHeight, NOTE_TABLE_ROW_HEIGHT)
    );
    if (next >= 0) focusRow(next);
  }

  function closeMenu(event: MouseEvent): void {
    (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
  }

  function toggleMenu(event: Event, id: string): void {
    const details = event.currentTarget as HTMLDetailsElement;
    if (!details.open) {
      if (menuUpId === id) menuUpId = null;
      return;
    }
    const pop = details.querySelector<HTMLElement>('.row-menu-pop');
    const scroller = scrollerEl;
    if (!pop || !scroller) return;
    const rowRect = details.getBoundingClientRect();
    const scrollRect = scroller.getBoundingClientRect();
    menuUpId = rowRect.bottom + (pop.offsetHeight || 84) > scrollRect.bottom - 4 ? id : null;
  }
</script>

<div class="table-wrap" bind:this={scrollerEl} onscroll={handleScroll}>
  <table
    aria-label="노트 목록"
    aria-rowcount={rows.length + 1}
    aria-colcount="8"
    style:--note-row-height={`${NOTE_TABLE_ROW_HEIGHT}px`}
  >
    <colgroup>
      <col class="col-select" />
      <col class="col-note" />
      <col class="col-type" />
      <col class="col-deck" />
      <col class="col-tags" />
      <col class="col-status" />
      <col class="col-due" />
      <col class="col-actions" />
    </colgroup>
    <thead>
      <tr aria-rowindex="1">
        <th class="select" scope="col">
          <input
            bind:this={selectAllEl}
            type="checkbox"
            aria-label="전체 선택"
            checked={allSelected}
            onchange={() => onToggleAll?.()}
          />
        </th>
        <th scope="col">노트</th>
        <th class="type" scope="col">유형</th>
        <th class="deck" scope="col">덱</th>
        <th class="tags" scope="col">태그</th>
        <th class="status-col" scope="col">상태</th>
        <th class="due" scope="col">다음 복습</th>
        <th class="actions" scope="col"><span class="sr-only">작업</span></th>
      </tr>
    </thead>
    <tbody>
      {#if rows.length === 0}
        <tr>
          <td colspan="8" class="empty">조건에 맞는 노트가 없습니다.</td>
        </tr>
      {:else}
        {#each plan.slices as slice, sliceIndex (sliceIndex)}
          {#if slice.padBefore > 0}
            <tr class="spacer" aria-hidden="true">
              <td colspan="8" style:height={`${slice.padBefore}px`}></td>
            </tr>
          {/if}
          {#each rows.slice(slice.start, slice.end) as row, offset (row.id)}
            {@const rowIndex = slice.start + offset}
            <tr
              class:selected={selected.has(row.id)}
              class:focused={effectiveFocused === rowIndex}
              aria-rowindex={rowIndex + 2}
              aria-selected={selected.has(row.id)}
              data-note-row
              data-row-index={rowIndex}
              tabindex={tabbableIndex === rowIndex ? 0 : -1}
              onfocusin={() => (focusedIndex = rowIndex)}
              onkeydown={(event) => handleRowKeydown(event, rowIndex)}
            >
              <td class="select">
                <input
                  type="checkbox"
                  aria-label={`${row.sortText} 선택`}
                  checked={selected.has(row.id)}
                  onchange={() => onToggle?.(row.id)}
                />
              </td>
              <td class="note">
                <a
                  href={resolve('/(local)/notes/[id]', { id: row.id })}
                  onclick={(event) => onActivate?.(row.id, event)}
                >
                  {row.sortText || '(빈 노트)'}
                </a>
                <span class="subtitle">{row.subtitle || '\u00a0'}</span>
                {#if row.leech || row.suspended}
                  <span class="chips">
                    {#if row.leech}
                      <span class="chip leech">거머리</span>
                    {/if}
                    {#if row.suspended}
                      <span class="chip suspended">보류</span>
                    {/if}
                  </span>
                {/if}
              </td>
              <td class="type" title={row.notetypeName}>{row.notetypeName}</td>
              <td class="deck" title={row.deckLabel}>{row.deckLabel}</td>
              <td class="tags">
                <span class="tag-chips">
                  {#each row.tags as tag (tag)}
                    <span class="chip">{tag}</span>
                  {:else}
                    <span class="muted">—</span>
                  {/each}
                </span>
              </td>
              <td class="status-col">
                <span class="status status-{row.status}">
                  <span class="status-dot" aria-hidden="true"></span>
                  <span class="status-label">{statusLabel(row.status)}</span>
                </span>
              </td>
              <td class="due">{formatDue(row.nextDueAt, now, timezone)}</td>
              <td class="actions">
                <details
                  class="row-menu"
                  class:up={menuUpId === row.id}
                  ontoggle={(event) => toggleMenu(event, row.id)}
                >
                  <summary aria-label={`${row.sortText} 더보기`} title="더보기">
                    <Icon name="more" />
                  </summary>
                  <div class="row-menu-pop">
                    <button
                      type="button"
                      onclick={(event) => {
                        closeMenu(event);
                        onEdit?.(row.id);
                      }}
                    >
                      편집
                    </button>
                    <button
                      type="button"
                      class="danger"
                      onclick={(event) => {
                        closeMenu(event);
                        onDelete?.(row.id);
                      }}
                    >
                      삭제
                    </button>
                  </div>
                </details>
              </td>
            </tr>
          {/each}
        {/each}
        {#if plan.padAfter > 0}
          <tr class="spacer" aria-hidden="true">
            <td colspan="8" style:height={`${plan.padAfter}px`}></td>
          </tr>
        {/if}
      {/if}
    </tbody>
  </table>
</div>

<style>
  .table-wrap {
    width: 100%;
    height: clamp(240px, calc(100vh - 270px), 680px);
    overflow: auto;
    /* Keep wide table overflow inside this scroller at the 768px tablet width. */
    contain: paint;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
    overscroll-behavior: contain;
  }

  table {
    width: 100%;
    min-width: 980px;
    table-layout: fixed;
    border-collapse: separate;
    border-spacing: 0;
    font-size: var(--dims-text-sm);
  }

  .col-select {
    width: 48px;
  }

  .col-type {
    width: 112px;
  }

  .col-deck {
    width: 148px;
  }

  .col-tags {
    width: 168px;
  }

  .col-status {
    width: 96px;
  }

  .col-due {
    width: 132px;
  }

  .col-actions {
    width: 46px;
  }

  th,
  td {
    padding: 8px 14px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: middle;
    box-sizing: border-box;
    overflow: hidden;
  }

  thead th {
    position: sticky;
    top: 0;
    z-index: 3;
    height: 48px;
    padding-top: 0;
    padding-bottom: 0;
    background: var(--dims-tint);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  tbody tr[data-note-row] {
    height: var(--note-row-height, 84px);
  }

  tbody tr[data-note-row] td {
    height: var(--note-row-height, 84px);
  }

  tbody tr.spacer td {
    padding: 0;
    border: 0;
    line-height: 0;
    font-size: 0;
  }

  tbody tr[data-note-row]:hover {
    background: var(--dims-tint);
  }

  tr.selected,
  tr.selected:hover {
    background: var(--dims-active);
  }

  tr.focused {
    outline: 2px solid var(--dims-border-strong);
    outline-offset: -2px;
  }

  .select {
    padding-right: 4px;
    text-align: center;
  }

  .select input {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--dims-ink);
  }

  .note a {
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

  .note a:hover,
  .note a:focus-visible {
    text-decoration: underline;
  }

  .subtitle {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-top: 2px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.4;
  }

  .chips {
    display: flex;
    flex-wrap: nowrap;
    gap: 4px;
    margin-top: 4px;
    overflow: hidden;
    height: 20px;
  }

  .chip {
    display: inline-block;
    margin: 1px 4px 1px 0;
    padding: 2px var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
    line-height: 1.4;
  }

  .chips .chip {
    flex: 0 0 auto;
    margin: 0;
  }

  .tag-chips {
    display: block;
    max-height: 44px;
    overflow: hidden;
    line-height: 1.4;
  }

  .tag-chips .chip {
    margin: 1px 4px 1px 0;
  }

  .chip.leech {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .chip.suspended {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .type {
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  td.deck {
    color: var(--dims-body);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  td.tags {
    color: var(--dims-body);
  }

  .status-col {
    white-space: nowrap;
  }

  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
  }

  .status-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .status-active .status-dot {
    background: var(--dims-review);
  }

  .status-draft .status-dot {
    background: var(--dims-learning);
  }

  .status-pending_delete .status-dot {
    background: var(--dims-danger);
  }

  .status-pending_delete .status-label {
    color: var(--dims-danger);
  }

  td.due {
    color: var(--dims-ink);
    white-space: nowrap;
  }

  .actions {
    padding-left: 4px;
    padding-right: var(--dims-space-1);
    text-align: right;
    overflow: visible;
  }

  .row-menu {
    position: relative;
    display: inline-block;
  }

  .row-menu summary {
    position: relative;
    list-style: none;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .row-menu summary::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: max(100%, var(--dims-field-h));
    height: max(100%, var(--dims-field-h));
    transform: translate(-50%, -50%);
  }

  .row-menu summary::-webkit-details-marker {
    display: none;
  }

  .row-menu summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .row-menu-pop {
    position: absolute;
    right: 0;
    top: 34px;
    z-index: 15;
    display: flex;
    flex-direction: column;
    min-width: 112px;
    padding: 6px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
  }

  .row-menu.up .row-menu-pop {
    top: auto;
    bottom: 34px;
  }

  .row-menu-pop button {
    min-height: 34px;
    padding: 0 var(--dims-space-1);
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-sm);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .row-menu-pop button:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .row-menu-pop button.danger {
    color: var(--dims-danger);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .empty {
    padding: var(--dims-space-4) 12px;
    text-align: center;
    color: var(--dims-ink-muted);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
