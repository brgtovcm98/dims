<script lang="ts">
  import { app } from '../state/app.svelte.js';

  let { compact = false }: { compact?: boolean } = $props();
</script>

<div class="toasts" aria-live="polite" aria-atomic="false">
  {#each app.toasts as toast (toast.id)}
    <div class="toast" class:compact>
      <span>{toast.message}</span>
      {#if toast.actionLabel && toast.action}
        <button
          type="button"
          class="action"
          onclick={() => {
            toast.action?.();
            app.dismissToast(toast.id);
          }}
        >
          {toast.actionLabel}
        </button>
      {/if}
      <button
        type="button"
        class="close"
        aria-label="알림 닫기"
        onclick={() => app.dismissToast(toast.id)}
      >
        ×
      </button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    right: 24px;
    bottom: 20px;
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--dims-space-1);
    width: auto;
    max-width: calc(100vw - 48px);
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: center;
    gap: var(--dims-toast-gap);
    max-width: 100%;
    min-height: 43px;
    padding: var(--dims-toast-pad-y) var(--dims-toast-pad-x);
    border-radius: var(--dims-toast-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    box-shadow: var(--dims-shadow-popover);
    font-size: var(--dims-toast-font-size);
    line-height: 1.45;
    pointer-events: auto;
  }

  .toast span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .action {
    flex: 0 0 auto;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: var(--dims-font-weight-bold);
    text-decoration: underline;
    padding: 0;
    white-space: nowrap;
  }

  .close {
    flex: 0 0 auto;
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 18px;
    line-height: 1;
    padding: 0;
  }

  @media (max-width: 767px) {
    .toasts {
      right: 16px;
      bottom: calc(76px + env(safe-area-inset-bottom));
      max-width: calc(100vw - 32px);
    }
  }

  :global(html[data-device='phone']) .toasts {
    right: 16px;
    bottom: calc(76px + env(safe-area-inset-bottom));
    max-width: calc(100vw - 32px);
  }
</style>
