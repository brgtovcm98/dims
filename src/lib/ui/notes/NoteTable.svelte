<script lang="ts">
  import { resolve } from '$app/paths';
  import { formatDue, statusLabel, type NoteListItem } from './model.js';
  import Icon from '../components/Icon.svelte';

  let {
    rows,
    selected = new Set<string>(),
    timezone,
    now,
    onToggle,
    onActivate,
    onEdit,
    onDelete
  }: {
    rows: NoteListItem[];
    selected?: ReadonlySet<string>;
    timezone: string;
    now: number;
    onToggle?: (id: string) => void;
    onActivate?: (id: string, event: MouseEvent) => void;
    onEdit?: (id: string) => void;
    onDelete?: (id: string) => void;
  } = $props();

  function closeMenu(event: MouseEvent): void {
    (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
  }
</script>

<div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th class="select" scope="col"><span class="sr-only">선택</span></th>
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
      {#each rows as row (row.id)}
        <tr class:selected={selected.has(row.id)}>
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
            {#if row.subtitle}
              <span class="subtitle">{row.subtitle}</span>
            {/if}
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
          <td class="type">{row.notetypeName}</td>
          <td class="deck">{row.deckLabel}</td>
          <td class="tags">
            {#each row.tags as tag (tag)}
              <span class="chip">{tag}</span>
            {:else}
              <span class="muted">—</span>
            {/each}
          </td>
          <td class="status-col">
            <span class="status status-{row.status}">
              <span class="status-dot" aria-hidden="true"></span>
              <span class="status-label">{statusLabel(row.status)}</span>
            </span>
          </td>
          <td class="due">{formatDue(row.nextDueAt, now, timezone)}</td>
          <td class="actions">
            <details class="row-menu">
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
      {:else}
        <tr>
          <td colspan="8" class="empty">조건에 맞는 노트가 없습니다.</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .table-wrap {
    width: 100%;
    overflow-x: auto;
    /* Keep wide table overflow inside this scroller at the 768px tablet width. */
    contain: paint;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: 12px 14px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: middle;
  }

  th {
    height: 48px;
    padding-top: 0;
    padding-bottom: 0;
    background: var(--dims-tint);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  tbody tr:last-child td {
    border-bottom: 0;
  }

  tbody tr:hover {
    background: var(--dims-tint);
  }

  tr.selected {
    background: var(--dims-active);
  }

  tr.selected:hover {
    background: var(--dims-active);
  }

  .select {
    width: 48px;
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
    display: block;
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
    display: block;
    margin-top: 2px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.4;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }

  .chip {
    display: inline-block;
    margin: 2px 4px 2px 0;
    padding: 2px var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .chips .chip {
    margin: 0;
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
  }

  .deck {
    color: var(--dims-body);
    min-width: 96px;
  }

  .tags {
    min-width: 96px;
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

  .due {
    color: var(--dims-ink);
    white-space: nowrap;
  }

  .actions {
    width: 44px;
    padding-left: 4px;
    padding-right: var(--dims-space-1);
    text-align: right;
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
