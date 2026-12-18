<script lang="ts">
  import Badge from './Badge.svelte';

  export interface TabItem {
    id: string;
    label: string;
    /** Visually shortened label on phone; accessibility name stays `label`. */
    phoneLabel?: string;
    count?: string | number | null;
    ariaLabel?: string;
    idAttr?: string;
    controls?: string;
  }

  let {
    items,
    value,
    onchange,
    variant = 'underline',
    size = 'md',
    semantics = 'tabs',
    ariaLabel,
    tag = 'div',
    full = false,
    densePhone = false,
    class: className = ''
  }: {
    items: readonly TabItem[];
    value: string;
    onchange: (id: string) => void;
    variant?: 'underline' | 'segmented';
    size?: 'md' | 'sm' | 'code';
    semantics?: 'tabs' | 'pressed' | 'page';
    ariaLabel?: string;
    tag?: 'div' | 'nav';
    full?: boolean;
    densePhone?: boolean;
    class?: string;
  } = $props();

  let root = $state<HTMLElement | undefined>();
  let pendingFocus = $state<string | null>(null);

  $effect(() => {
    const targetId = pendingFocus;
    if (!targetId || value !== targetId) return;
    pendingFocus = null;
    const buttons = root?.querySelectorAll<HTMLButtonElement>('button[data-tab-id]') ?? [];
    const target = [...buttons].find((button) => button.dataset.tabId === targetId);
    if (!target) return;
    target.focus();
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  function onKeydown(event: KeyboardEvent, index: number): void {
    let nextIndex: number;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else return;
    event.preventDefault();
    const next = items[nextIndex];
    if (!next) return;
    pendingFocus = next.id;
    onchange(next.id);
  }

  const classes = $derived(
    [
      'tabs',
      variant,
      variant === 'underline' ? size : '',
      full ? 'full' : '',
      densePhone ? 'dense-phone' : '',
      className
    ]
      .filter(Boolean)
      .join(' ')
  );
</script>

<svelte:element
  this={tag}
  bind:this={root}
  class={classes}
  role={semantics === 'tabs' ? 'tablist' : undefined}
  aria-label={ariaLabel}
>
  {#each items as item, index (item.id)}
    {@const selected = value === item.id}
    <button
      type="button"
      class:active={selected}
      data-tab-id={item.id}
      id={item.idAttr}
      role={semantics === 'tabs' ? 'tab' : undefined}
      aria-selected={semantics === 'tabs' ? selected : undefined}
      aria-pressed={semantics === 'pressed' ? selected : undefined}
      aria-current={semantics === 'page' ? (selected ? 'page' : undefined) : undefined}
      aria-controls={item.controls}
      aria-label={item.ariaLabel}
      tabindex={selected ? 0 : -1}
      onclick={() => onchange(item.id)}
      onkeydown={(event) => onKeydown(event, index)}
    >
      <span class="tab-label" data-phone-label={item.phoneLabel}>{item.label}</span>
      {#if item.count !== undefined && item.count !== null && item.count !== ''}
        <Badge label={item.count} tone="active" />
      {/if}
    </button>
  {/each}
</svelte:element>

<style>
  .tabs {
    display: flex;
    min-width: 0;
  }

  .underline {
    align-items: flex-end;
    gap: var(--dims-tabs-underline-gap);
    border-bottom: 1px solid var(--dims-line);
    overflow-x: auto;
    white-space: nowrap;
    scrollbar-width: thin;
    -webkit-overflow-scrolling: touch;
  }

  .underline button {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-tabs-underline-h);
    margin-bottom: -1px;
    padding: 0 0 10px;
    border: 0;
    border-bottom: var(--dims-tabs-underline-indicator) solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-tabs-underline-font-size);
    font-weight: var(--dims-tabs-underline-font-weight);
    line-height: var(--dims-leading-normal);
    cursor: pointer;
  }

  .underline button:hover {
    color: var(--dims-ink);
  }

  .underline button.active {
    border-bottom-color: var(--dims-ink);
    color: var(--dims-ink);
    font-weight: var(--dims-tabs-underline-font-weight-active);
  }

  .underline.sm {
    gap: var(--dims-tabs-underline-gap-settings);
  }

  .underline.sm button {
    min-height: var(--dims-tabs-underline-h-compact);
    padding-bottom: var(--dims-space-1);
    border-bottom-width: var(--dims-tabs-underline-indicator-compact);
  }

  .underline.code {
    gap: 2px;
    flex: 1;
  }

  .underline.code button {
    min-height: var(--dims-tabs-underline-h-code);
    margin-bottom: 0;
    padding: var(--dims-space-1) 10px;
    border-bottom-width: var(--dims-tabs-underline-indicator-compact);
    font-size: var(--dims-text-xs);
  }

  .segmented {
    display: inline-grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    align-items: center;
    height: var(--dims-tabs-segmented-h);
    padding: var(--dims-tabs-segmented-pad);
    border-radius: var(--dims-tabs-segmented-radius);
    background: var(--dims-soft);
  }

  .segmented.full {
    display: grid;
    width: 100%;
  }

  .segmented button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--dims-tabs-segmented-item-h);
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-tabs-segmented-item-radius);
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-tabs-segmented-font-size);
    font-weight: var(--dims-tabs-segmented-font-weight);
    line-height: 1.45;
    white-space: nowrap;
    cursor: pointer;
  }

  .segmented button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-weight: var(--dims-tabs-segmented-font-weight-active);
    box-shadow: var(--dims-shadow-control);
  }

  @media (max-width: 767px) {
    .underline button {
      min-height: var(--dims-tabs-underline-h-phone);
      padding-bottom: var(--dims-space-1);
      font-size: var(--dims-tabs-underline-font-size-phone);
    }

    .underline.sm button {
      min-height: var(--dims-field-h);
      font-size: var(--dims-text-xs);
    }

    .underline .tab-label[data-phone-label] {
      font-size: 0;
    }

    .underline .tab-label[data-phone-label]::after {
      content: attr(data-phone-label);
      font-size: var(--dims-text-xs);
    }

    .underline.dense-phone button {
      font-size: var(--dims-text-sm);
    }

    .underline.code button {
      min-height: 32px;
      padding: var(--dims-space-1) 10px;
      font-size: var(--dims-text-xs);
    }
  }

  :global(html[data-device='phone']) .underline button {
    min-height: var(--dims-tabs-underline-h-phone);
    padding-bottom: var(--dims-space-1);
    font-size: var(--dims-tabs-underline-font-size-phone);
  }

  :global(html[data-device='phone']) .underline.sm button {
    min-height: var(--dims-field-h);
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .underline .tab-label[data-phone-label] {
    font-size: 0;
  }

  :global(html[data-device='phone']) .underline .tab-label[data-phone-label]::after {
    content: attr(data-phone-label);
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .underline.dense-phone button {
    font-size: var(--dims-text-sm);
  }

  :global(html[data-device='phone']) .underline.code button {
    min-height: 32px;
    padding: var(--dims-space-1) 10px;
    font-size: var(--dims-text-xs);
  }
</style>
