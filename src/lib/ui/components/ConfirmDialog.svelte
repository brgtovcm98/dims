<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import { tick } from 'svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  type IconName = ComponentProps<typeof Icon>['name'];

  let {
    open,
    title,
    description,
    chip,
    wide = false,
    confirmLabel = '확인',
    cancelLabel = '취소',
    showCancel = true,
    showClose = false,
    closeLabel = '닫기',
    confirmIcon,
    tone = 'primary',
    busy = false,
    confirmDisabled = false,
    dismissible = true,
    onconfirm,
    oncancel,
    children
  }: {
    open: boolean;
    title: string;
    description?: string;
    chip?: string;
    wide?: boolean;
    confirmLabel?: string;
    cancelLabel?: string;
    showCancel?: boolean;
    showClose?: boolean;
    closeLabel?: string;
    confirmIcon?: IconName;
    tone?: 'primary' | 'danger';
    busy?: boolean;
    confirmDisabled?: boolean;
    dismissible?: boolean;
    onconfirm: () => void | Promise<void>;
    oncancel: () => void;
    children?: Snippet;
  } = $props();

  let dialogElement = $state<HTMLDivElement>();

  $effect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    void tick().then(() => {
      const buttons = dialogElement?.querySelectorAll<HTMLButtonElement>('button');
      buttons?.[buttons.length - 1]?.focus();
    });
    return () => previous?.focus?.();
  });

  function onKeydown(event: KeyboardEvent): void {
    if (!open) return;
    if (event.key === 'Escape' && dismissible) {
      event.preventDefault();
      oncancel();
    }
    if (event.key === 'Tab' && dialogElement) {
      const focusable = dialogElement.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
  <div class="overlay" role="presentation">
    <div
      class="dialog"
      class:wide
      role="dialog"
      aria-modal="true"
      aria-labelledby="dialog-title"
      aria-describedby={description ? 'dialog-description' : undefined}
      bind:this={dialogElement}
    >
      {#if chip}
        <div class="chip-row">
          <span class="chip">{chip}</span>
        </div>
      {/if}
      <div class="head">
        <h2 id="dialog-title">{title}</h2>
        {#if showClose}
          <button
            type="button"
            class="close"
            aria-label={closeLabel}
            onclick={oncancel}
            disabled={busy}
          >
            <Icon name="close" />
          </button>
        {/if}
      </div>
      {#if description || children}
        <div class="body">
          {#if description}
            <p id="dialog-description" class="description">{description}</p>
          {/if}
          {#if children}
            <div class="content">{@render children()}</div>
          {/if}
        </div>
      {/if}
      <div class="actions">
        {#if showCancel}
          <Button variant="secondary" onclick={oncancel} disabled={busy}>{cancelLabel}</Button>
        {/if}
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          onclick={() => void onconfirm()}
          loading={busy}
          disabled={confirmDisabled}
          ariaLabel={confirmLabel}
        >
          {#if confirmIcon}<Icon name={confirmIcon} />{/if}
          {confirmLabel}
        </Button>
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
    background: var(--dims-scrim);
  }

  .dialog {
    width: min(440px, 100%);
    max-height: min(80vh, 640px);
    overflow: auto;
    background: var(--dims-paper);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    padding: var(--dims-space-3);
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  .dialog.wide {
    width: min(528px, 100%);
    padding: 0;
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .head h2 {
    font-size: var(--dims-text-lg);
    line-height: 1.35;
    font-weight: 700;
  }

  .wide .head {
    align-items: center;
    padding: var(--dims-space-3) var(--dims-space-3) 0 var(--dims-space-4);
  }

  .wide .head h2 {
    font-size: var(--dims-text-xl);
    line-height: 1.25;
  }

  .close {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    flex: 0 0 auto;
    border: 0;
    border-radius: var(--dims-radius);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .close:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    margin-top: var(--dims-space-2);
  }

  .wide .body {
    padding: var(--dims-space-2) var(--dims-space-4) var(--dims-space-3);
    gap: var(--dims-space-3);
  }

  .chip-row {
    display: flex;
    padding-bottom: var(--dims-space-1);
  }

  .wide .chip-row {
    padding: var(--dims-space-3) var(--dims-space-3) 0 var(--dims-space-4);
  }

  .chip {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .description {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .content {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    margin-top: var(--dims-space-1);
  }

  .wide .actions {
    margin-top: 0;
    padding: 20px var(--dims-space-4);
    border-top: 1px solid var(--dims-line);
  }

  @media (max-width: 767px) {
    .overlay {
      place-items: end center;
      padding: 0;
    }

    .dialog {
      width: 100%;
      max-height: 88vh;
      border-radius: var(--dims-radius) var(--dims-radius) 0 0;
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }

    .dialog.wide {
      padding: 0;
    }

    .chip-row {
      padding-bottom: var(--dims-space-1);
    }

    .wide .chip-row {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }

    .wide .head {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }

    .wide .body {
      padding: var(--dims-space-2) var(--dims-space-2) var(--dims-space-3);
      gap: var(--dims-space-2);
    }

    .wide .actions {
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }
  }
</style>
