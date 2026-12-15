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
    padding: var(--dims-space-2);
    background: color-mix(in srgb, var(--dims-ink) 48%, transparent);
  }

  .dialog {
    width: min(420px, 100%);
    max-width: 100%;
    max-height: min(88vh, 640px);
    overflow: auto;
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    padding: var(--dims-space-3);
    box-shadow: var(--dims-shadow-popover);
  }

  h2 {
    margin: 0 0 var(--dims-space-1);
    font-size: 18px;
  }

  p {
    margin: 0 0 var(--dims-space-3);
    line-height: 1.5;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--dims-space-1);
  }

  button {
    min-height: 40px;
    padding: 0 var(--dims-space-2);
    border: 1px solid transparent;
    border-radius: var(--dims-radius);
    font: inherit;
    cursor: pointer;
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  button.secondary {
    border-color: var(--dims-border);
    background: var(--dims-paper);
    color: var(--dims-body);
  }

  button.danger {
    background: var(--dims-danger);
    color: var(--dims-on-danger);
  }

  @media (max-width: 767px) {
    .backdrop {
      place-items: end center;
      padding: 0;
    }

    .dialog {
      width: 100%;
      border-radius: var(--dims-radius) var(--dims-radius) 0 0;
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }

    .actions {
      flex-wrap: wrap;
    }

    .actions button {
      flex: 1 1 auto;
    }
  }
</style>
