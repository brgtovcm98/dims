<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends Omit<
    HTMLAttributes<HTMLElement>,
    'class' | 'children' | 'onclick' | 'disabled'
  > {
    href?: string;
    danger?: boolean;
    bold?: boolean;
    disabled?: boolean;
    class?: string;
    onclick?: (event: MouseEvent) => void;
    children?: Snippet;
  }

  let {
    href,
    danger = false,
    bold = false,
    disabled = false,
    class: className = '',
    onclick,
    children,
    ...rest
  }: Props = $props();

  // Callers resolve internal hrefs before passing them in, so the anchor props
  // are forwarded together as an attribute object.
  const linkAttributes = $derived({
    ...rest,
    href,
    'aria-disabled': disabled ? ('true' as const) : undefined,
    tabindex: disabled ? -1 : rest.tabindex
  });
</script>

{#if href !== undefined}
  <a
    class="menu-item {className}"
    class:danger
    class:bold
    class:disabled
    {...linkAttributes}
    onclick={(event) => {
      if (disabled) {
        event.preventDefault();
        return;
      }
      onclick?.(event);
    }}
  >
    {@render children?.()}
  </a>
{:else}
  <button
    type="button"
    class="menu-item {className}"
    class:danger
    class:bold
    {disabled}
    {...rest}
    {onclick}
  >
    {@render children?.()}
  </button>
{/if}

<style>
  .menu-item {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
    min-height: var(--dims-menu-item-h);
    padding: 0 var(--dims-menu-item-pad-x);
    border: 0;
    border-radius: var(--dims-menu-item-radius);
    background: transparent;
    color: var(--dims-ink);
    text-align: left;
    font-size: var(--dims-menu-item-font-size);
    font-weight: var(--dims-menu-item-font-weight);
    line-height: 1.4;
    white-space: nowrap;
  }

  .menu-item:hover:not(:disabled):not(.disabled),
  .menu-item:focus-visible {
    background: var(--dims-soft);
  }

  .menu-item :global(svg) {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .menu-item.bold {
    font-weight: var(--dims-menu-item-font-weight-bold);
  }

  .menu-item.danger {
    color: var(--dims-danger);
  }

  .menu-item.danger :global(svg) {
    color: var(--dims-danger);
  }

  .menu-item:disabled,
  .menu-item.disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  @media (max-width: 767px) {
    .menu-item {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .menu-item {
    min-height: var(--dims-field-h);
  }
</style>
