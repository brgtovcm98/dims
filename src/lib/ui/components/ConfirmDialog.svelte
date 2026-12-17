<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import Button from './Button.svelte';
  import { dialogFocus } from './dialog-focus.js';
  import Icon from './Icon.svelte';

  type IconName = ComponentProps<typeof Icon>['name'];

  let {
    open,
    title,
    description,
    chip,
    variant = 'dialog',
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
    variant?: 'dialog' | 'help';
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

  function initialFocusTarget(dialog: HTMLElement): HTMLElement | null {
    const actionButtons = [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')];
    if (tone === 'danger') {
      const cancel = showCancel ? actionButtons[0] : null;
      if (cancel && !cancel.disabled) return cancel;
      const close = dialog.querySelector<HTMLButtonElement>('.close:not(:disabled)');
      if (close) return close;
      return dialog;
    }
    const confirm = actionButtons[actionButtons.length - 1];
    if (confirm && !confirm.disabled) return confirm;
    return actionButtons.find((button) => !button.disabled) ?? dialog;
  }
</script>

{#if open}
  <div class="overlay" class:help={variant === 'help'} role="presentation">
    <div
      class="dialog"
      class:help={variant === 'help'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dialog-title"
      aria-describedby={description ? 'dialog-description' : undefined}
      use:dialogFocus={{
        initialFocus: initialFocusTarget,
        onEscape: () => {
          if (dismissible) oncancel();
        }
      }}
    >
      {#if chip}
        <div class="chip-row">
          <span class="chip">{chip}</span>
        </div>
      {/if}
      <div class="head" class:has-close={showClose}>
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
    background: var(--dims-dialog-scrim);
  }

  .overlay.help {
    background: var(--dims-dialog-scrim-help);
  }

  .dialog {
    width: min(var(--dims-dialog-width), 100%);
    max-height: min(80vh, 640px);
    overflow: auto;
    padding: 0;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-dialog-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-dialog);
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  .dialog.help {
    width: min(var(--dims-dialog-width-help), 100%);
    padding: 28px;
    gap: var(--dims-space-2);
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding: var(--dims-dialog-header-padding-top) var(--dims-dialog-header-padding-right) 0
      var(--dims-dialog-padding-x);
  }

  .head.has-close {
    align-items: center;
    padding-top: var(--dims-dialog-header-padding-top-close);
  }

  .head h2 {
    color: var(--dims-ink);
    font-size: var(--dims-dialog-title-size);
    line-height: var(--dims-dialog-title-line-height);
    font-weight: 700;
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
    gap: var(--dims-dialog-body-gap);
    margin-top: var(--dims-space-2);
    padding: 0 var(--dims-dialog-padding-x) var(--dims-space-3);
  }

  .chip-row {
    display: flex;
    padding: var(--dims-dialog-header-padding-top) var(--dims-dialog-padding-x) 0;
  }

  .chip-row + .head {
    padding-top: var(--dims-space-2);
  }

  .chip {
    align-self: flex-start;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-weight: 700;
    line-height: 1.45;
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
    margin-top: 0;
    padding: var(--dims-dialog-footer-padding-y) var(--dims-dialog-padding-x);
    border-top: 1px solid var(--dims-line);
  }

  .help .chip-row,
  .help .head,
  .help .body,
  .help .actions {
    padding: 0;
    margin-top: 0;
  }

  .help .body {
    gap: var(--dims-space-2);
  }

  .help .head h2 {
    font-size: var(--dims-dialog-title-size-help);
  }

  .help .actions {
    border-top: 0;
  }

  @media (max-width: 767px) {
    .overlay {
      place-items: end center;
      padding: 0;
    }

    .dialog {
      width: 100%;
      max-height: 88vh;
      border-radius: var(--dims-dialog-radius) var(--dims-dialog-radius) 0 0;
    }

    .dialog.help {
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }

    .chip-row {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }

    .head {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }

    .head.has-close {
      padding-top: var(--dims-space-2);
    }

    .body {
      padding: 0 var(--dims-space-2) var(--dims-space-3);
      gap: var(--dims-space-2);
    }

    .actions {
      padding: var(--dims-space-2);
      padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
    }

    .help .chip-row,
    .help .head,
    .help .body,
    .help .actions {
      padding: 0;
    }
  }

  :global(html[data-device='phone']) .overlay {
    place-items: end center;
    padding: 0;
  }

  :global(html[data-device='phone']) .dialog {
    width: 100%;
    max-height: 88vh;
    border-radius: var(--dims-dialog-radius) var(--dims-dialog-radius) 0 0;
  }

  :global(html[data-device='phone']) .dialog.help {
    padding: var(--dims-space-2);
    padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) .chip-row {
    padding: var(--dims-space-2) var(--dims-space-2) 0;
  }

  :global(html[data-device='phone']) .head {
    padding: var(--dims-space-2) var(--dims-space-2) 0;
  }

  :global(html[data-device='phone']) .head.has-close {
    padding-top: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .body {
    padding: 0 var(--dims-space-2) var(--dims-space-3);
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .actions {
    padding: var(--dims-space-2);
    padding-bottom: calc(var(--dims-space-2) + env(safe-area-inset-bottom));
  }

  :global(html[data-device='phone']) .help .chip-row,
  :global(html[data-device='phone']) .help .head,
  :global(html[data-device='phone']) .help .body,
  :global(html[data-device='phone']) .help .actions {
    padding: 0;
  }
</style>
