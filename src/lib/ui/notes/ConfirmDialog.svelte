<script lang="ts">
  let {
    open,
    title,
    message,
    confirmLabel = '확인',
    cancelLabel = '취소',
    danger = false,
    onconfirm,
    oncancel
  }: {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    onconfirm: () => void;
    oncancel: () => void;
  } = $props();
</script>

{#if open}
  <div class="backdrop" role="presentation">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      <p>{message}</p>
      <div class="actions">
        <button type="button" class="secondary" onclick={oncancel}>{cancelLabel}</button>
        <button type="button" class:danger onclick={onconfirm}>{confirmLabel}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgb(0 0 0 / 0.45);
  }

  .dialog {
    width: min(420px, 100%);
    max-width: 100%;
    max-height: min(88vh, 640px);
    overflow: auto;
    border-radius: var(--dims-radius-8, 8px);
    background: var(--dims-surface-paper, #fff);
    color: var(--dims-content-body, #24272c);
    padding: 24px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.2);
  }

  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }

  p {
    margin: 0 0 24px;
    line-height: 1.5;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  button {
    min-height: 40px;
    padding: 0 16px;
    border: 1px solid transparent;
    border-radius: var(--dims-radius-8, 8px);
    font: inherit;
    cursor: pointer;
    background: var(--dims-surface-action, #2f6fed);
    color: var(--dims-content-inverse, #fff);
  }

  button.secondary {
    border-color: var(--dims-border-control, #c4c8ce);
    background: var(--dims-surface-paper, #fff);
    color: var(--dims-content-body, #24272c);
  }

  button.danger {
    background: var(--dims-content-danger, #c0392b);
  }

  @media (max-width: 767px) {
    .backdrop {
      place-items: end center;
      padding: 0;
    }

    .dialog {
      width: 100%;
      border-radius: var(--dims-radius, 8px) var(--dims-radius, 8px) 0 0;
      padding: var(--dims-space-2, 16px);
      padding-bottom: calc(var(--dims-space-2, 16px) + env(safe-area-inset-bottom));
    }

    .actions {
      flex-wrap: wrap;
    }

    .actions button {
      flex: 1 1 auto;
    }
  }
</style>
