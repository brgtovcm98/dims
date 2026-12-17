<script lang="ts">
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    open,
    info,
    busy = false,
    onconfirm,
    oncancel
  }: {
    open: boolean;
    info: { path: string; notes: number; cards: number | null } | null;
    busy?: boolean;
    onconfirm: () => void | Promise<void>;
    oncancel: () => void;
  } = $props();
</script>

<ConfirmDialog
  {open}
  wide
  title="노트를 삭제할까요?"
  confirmLabel="노트 삭제"
  confirmIcon="trash"
  tone="danger"
  {busy}
  {onconfirm}
  {oncancel}
>
  <p class="path">{info?.path ?? ''}</p>
  <div class="stats" aria-label="삭제 범위">
    <div class="stat">
      <span class="stat-label">삭제할 노트</span>
      <strong class="stat-value">{info ? `${info.notes}개` : '—'}</strong>
    </div>
    <div class="stat">
      <span class="stat-label">삭제할 카드</span>
      <strong class="stat-value">{info?.cards == null ? '—' : `${info.cards}장`}</strong>
    </div>
  </div>
  <p class="warning">이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.</p>
</ConfirmDialog>

<style>
  .path {
    margin: 0;
    color: var(--dims-body);
    font-size: var(--dims-text-md);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 14px 22px;
    background: var(--dims-canvas);
    border-radius: var(--dims-radius);
  }

  .stat {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .stat + .stat {
    padding-left: var(--dims-space-4);
    border-left: 1px solid var(--dims-line);
  }

  .stat-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .stat-value {
    font-size: var(--dims-text-lg);
    line-height: 1.25;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .warning {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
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
</style>
