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
    left: 50%;
    bottom: calc(24px + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    z-index: 60;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    width: min(520px, calc(100vw - 32px));
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    padding: 10px 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    box-shadow: var(--dims-shadow-popover);
    font-size: var(--dims-text-sm);
    pointer-events: auto;
  }

  .toast span {
    flex: 1;
  }

  .action {
    border: 0;
    background: transparent;
    color: inherit;
    font-weight: 700;
    text-decoration: underline;
    padding: 4px;
  }

  .close {
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 18px;
    line-height: 1;
    padding: 4px 6px;
  }

  @media (max-width: 767px) {
    .toasts {
      bottom: calc(76px + env(safe-area-inset-bottom));
    }
  }

  :global(html[data-device='phone']) .toasts {
    bottom: calc(76px + env(safe-area-inset-bottom));
  }
</style>
