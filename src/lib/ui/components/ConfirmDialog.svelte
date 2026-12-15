<script lang="ts">
  import type { Snippet } from 'svelte';
  import { tick } from 'svelte';
  import Button from './Button.svelte';

  let {
    open,
    title,
    description,
    chip,
    wide = false,
    confirmLabel = '확인',
    cancelLabel = '취소',
    showCancel = true,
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
        <span class="chip">{chip}</span>
      {/if}
      <h2 id="dialog-title">{title}</h2>
      {#if description}
        <p id="dialog-description" class="description">{description}</p>
      {/if}
      {#if children}
        <div class="content">{@render children()}</div>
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
    background: rgb(11 11 12 / 48%);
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
    gap: var(--dims-space-2);
  }

  .dialog.wide {
    width: min(520px, 100%);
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
  }
</style>
