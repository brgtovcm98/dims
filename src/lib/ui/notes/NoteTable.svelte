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

<div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th class="select" scope="col"><span class="sr-only">선택</span></th>
        <th scope="col">노트</th>
        <th class="type" scope="col">유형</th>
        <th class="deck" scope="col">덱</th>
        <th class="tags" scope="col">태그</th>
        <th scope="col">상태</th>
        <th class="due" scope="col">다음 복습</th>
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
            {#if row.leech}
              <span class="chip leech">거머리</span>
            {/if}
            {#if row.suspended}
              <span class="chip suspended">보류</span>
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
          <td>
            <span class="status status-{row.status}">{statusLabel(row.status)}</span>
          </td>
          <td class="due">{formatDue(row.nextDueAt, now, timezone)}</td>
        </tr>
      {:else}
        <tr>
          <td colspan="7" class="empty">조건에 맞는 노트가 없습니다.</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--dims-border-line, #d8dbe0);
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-paper, #fff);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }

  th,
  td {
    padding: 8px 12px;
    border-bottom: 1px solid var(--dims-border-line, #e6e8eb);
    text-align: left;
    vertical-align: top;
  }

  th {
    position: sticky;
    top: 0;
    background: var(--dims-surface-soft, #f6f7f9);
    color: var(--dims-content-muted, #5c626b);
    font-weight: 600;
  }

  tr.selected {
    background: var(--dims-surface-active, #eef4ff);
  }

  .select {
    width: 44px;
    text-align: center;
  }

  .select input {
    width: 20px;
    height: 20px;
  }

  .note a {
    color: var(--dims-content-ink, #111318);
    font-weight: 600;
    text-decoration: none;
  }

  .note a:hover,
  .note a:focus-visible {
    text-decoration: underline;
  }

  .chip {
    display: inline-block;
    margin: 2px 4px 2px 0;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--dims-surface-tint, #eef1f5);
    color: var(--dims-content-body, #24272c);
    font-size: 12px;
  }

  .chip.leech {
    background: var(--dims-surface-warning, #fff4d6);
    color: var(--dims-content-warning, #7a5b00);
  }

  .chip.suspended {
    background: var(--dims-surface-alert, #fdecea);
    color: var(--dims-content-danger, #a12b1f);
  }

  .status {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
  }

  .status-active {
    background: var(--dims-surface-success, #e7f6ec);
    color: var(--dims-content-success, #1d6b37);
  }

  .status-draft {
    background: var(--dims-surface-info, #e8f0fe);
    color: var(--dims-content-accent, #1a4fa0);
  }

  .status-pending_delete {
    background: var(--dims-surface-alert, #fdecea);
    color: var(--dims-content-danger, #a12b1f);
  }

  .muted {
    color: var(--dims-content-muted, #5c626b);
  }

  .empty {
    padding: 32px 12px;
    text-align: center;
    color: var(--dims-content-muted, #5c626b);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  @media (max-width: 767px) {
    .type,
    .deck,
    .due {
      display: none;
    }

    th,
    td {
      padding: 8px;
    }
  }
</style>
