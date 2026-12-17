<script lang="ts">
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    open,
    deckName,
    groupName = null,
    counts,
    busy = false,
    onconfirm,
    oncancel
  }: {
    open: boolean;
    deckName: string;
    groupName?: string | null;
    counts: { notes: number; cards: number } | null;
    busy?: boolean;
    onconfirm: () => void | Promise<void>;
    oncancel: () => void;
  } = $props();
</script>

<ConfirmDialog
  {open}
  title="덱을 삭제할까요?"
  confirmLabel="덱 삭제"
  confirmIcon="trash"
  tone="danger"
  {busy}
  {onconfirm}
  {oncancel}
>
  <p class="path">{groupName ? `${groupName} / ${deckName}` : deckName}</p>
  <div class="stats" aria-label="삭제 범위">
    <div class="stat">
      <span class="stat-label">삭제할 노트</span>
      <strong class="stat-value">{counts ? `${counts.notes}개` : '—'}</strong>
    </div>
    <div class="stat">
      <span class="stat-label">삭제할 카드</span>
      <strong class="stat-value">{counts ? `${counts.cards}장` : '—'}</strong>
    </div>
  </div>
  <p class="warning">덱에 포함된 노트와 카드가 모두 삭제됩니다. 복구할 수 없습니다.</p>
</ConfirmDialog>

<style>
  .path {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-md);
    font-weight: 500;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-height: 80px;
    padding: 14px 22px;
    background: var(--dims-canvas);
    border-radius: var(--dims-dialog-section-radius);
  }

  .stat {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .stat + .stat {
    padding-left: 22px;
    border-left: 1px solid var(--dims-line);
  }

  .stat-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    line-height: 1.45;
  }

  .stat-value {
    font-size: var(--dims-text-lg);
    line-height: 1.35;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .warning {
    margin: 0;
    color: var(--dims-danger);
    font-size: 14px;
    font-weight: 500;
    line-height: 1.5;
  }

  @media (max-width: 767px) {
    .stats {
      padding: 12px var(--dims-space-2);
    }

    .stat + .stat {
      padding-left: var(--dims-space-2);
    }
  }

  :global(html[data-device='phone']) .stats {
    padding: 12px var(--dims-space-2);
  }

  :global(html[data-device='phone']) .stat + .stat {
    padding-left: var(--dims-space-2);
  }
</style>
