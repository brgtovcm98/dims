<script lang="ts">
  import { resolve } from '$app/paths';
  import { formatDue, statusLabel, type NoteListItem } from './model.js';

  let {
    rows,
    selected = new Set<string>(),
    timezone,
    now,
    onToggle,
    onActivate
  }: {
    rows: NoteListItem[];
    selected?: ReadonlySet<string>;
    timezone: string;
    now: number;
    onToggle?: (id: string) => void;
    onActivate?: (id: string, event: MouseEvent) => void;
  } = $props();
</script>

<ul class="card-list" aria-label="노트 목록">
  {#each rows as row (row.id)}
    <li class="note-card" class:selected={selected.has(row.id)}>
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
      {#if row.subtitle}
        <p class="card-subtitle">{row.subtitle}</p>
      {/if}
      {#if row.leech || row.suspended}
        <p class="card-chips">
          {#if row.leech}<span class="chip leech">거머리</span>{/if}
          {#if row.suspended}<span class="chip suspended">보류</span>{/if}
        </p>
      {/if}
      <div class="card-meta">
        <span class="card-deck">{row.deckLabel}</span>
        <span class="card-due">다음 복습: {formatDue(row.nextDueAt, now, timezone)}</span>
      </div>
    </li>
  {:else}
    <li class="note-card empty">조건에 맞는 노트가 없습니다.</li>
  {/each}
</ul>

<style>
  .card-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    min-width: 0;
    max-width: 100%;
  }

  .note-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    padding: 14px 15px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
    color: var(--dims-body);
  }

  .note-card.selected {
    border-color: var(--dims-border-strong);
    background: var(--dims-active);
  }

  .card-top {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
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
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 650;
    line-height: 1.35;
    text-decoration: none;
    overflow-wrap: anywhere;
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
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    overflow-wrap: anywhere;
  }

  .card-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 0;
  }

  .chip {
    display: inline-block;
    padding: 2px var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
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

  .empty {
    display: block;
    padding: var(--dims-space-4) 12px;
    text-align: center;
    color: var(--dims-ink-muted);
  }
</style>
