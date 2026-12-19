<script lang="ts" generics="Value extends string">
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';

  let {
    label,
    value,
    options,
    chip = false,
    onchange
  }: {
    label: string;
    value: Value;
    options: readonly { value: Value; label: string }[];
    chip?: boolean;
    onchange: (value: Value) => void;
  } = $props();

  const id = $props.id();
  const listId = `${id}-options`;
  let root: HTMLSpanElement;
  let trigger: HTMLButtonElement;
  let popup = $state<HTMLDivElement>();
  let open = $state(false);
  let active = $state(0);
  let typed = '';
  let lastType = 0;
  const selected = $derived(options.findIndex((option) => option.value === value));

  $effect(() => {
    const count = options.length;
    if (count === 0) {
      if (open) open = false;
      if (active !== -1) active = -1;
      return;
    }
    if (active < 0) active = 0;
    else if (active >= count) active = count - 1;
  });

  function optionId(index: number): string {
    return `${listId}-${index}`;
  }

  function positionPopup(): void {
    if (!popup) return;
    const anchor = trigger.getBoundingClientRect();
    const inset = 8;
    const gap = 4;
    const viewport = document.documentElement;
    const width = Math.min(Math.max(anchor.width, 160), viewport.clientWidth - inset * 2);
    const left = Math.max(inset, Math.min(anchor.left, viewport.clientWidth - width - inset));
    popup.style.left = `${left}px`;
    popup.style.width = `${width}px`;

    const below = viewport.clientHeight - anchor.bottom - gap - inset;
    const above = anchor.top - gap - inset;
    const listHeight = popup.firstElementChild?.scrollHeight ?? 0;
    const placeAbove = below < listHeight && above > below;
    popup.style.top = placeAbove ? 'auto' : `${anchor.bottom + gap}px`;
    popup.style.bottom = placeAbove ? `${viewport.clientHeight - anchor.top + gap}px` : 'auto';
    popup.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`;
  }

  $effect(() => {
    if (!popup) return;
    popup.showPopover?.();
    positionPopup();
    window.addEventListener('resize', positionPopup);
    document.addEventListener('scroll', positionPopup, true);
    return () => {
      window.removeEventListener('resize', positionPopup);
      document.removeEventListener('scroll', positionPopup, true);
    };
  });

  $effect(() => {
    if (active < 0 || active >= options.length) return;
    popup?.querySelector(`[id="${optionId(active)}"]`)?.scrollIntoView?.({ block: 'nearest' });
  });

  function show(): void {
    if (options.length === 0) return;
    active = selected >= 0 ? selected : 0;
    typed = '';
    open = true;
  }

  function choose(index: number): void {
    const option = options[index];
    if (option && option.value !== value) onchange(option.value);
    open = false;
  }

  function onOutsidePointer(event: PointerEvent): void {
    if (open && !event.composedPath().includes(root)) open = false;
  }

  function searchOption(key: string, now: number): void {
    const character = key.toLocaleLowerCase();
    typed = now - lastType < 500 ? typed + character : character;
    lastType = now;
    const repeating = [...typed].every((letter) => letter === character);
    const query = repeating ? character : typed;
    const start = repeating ? active + 1 : active;
    for (let offset = 0; offset < options.length; offset += 1) {
      const index = (start + offset) % options.length;
      if (options[index]?.label.toLocaleLowerCase().startsWith(query)) {
        active = index;
        break;
      }
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    const { key } = event;
    if (options.length === 0) {
      if (open) open = false;
      return;
    }
    switch (key) {
      case 'Escape':
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        open = false;
        return;
      case 'Tab':
        if (open) choose(active);
        return;
      case 'Enter':
      case ' ':
        if (open) {
          event.preventDefault();
          choose(active);
        }
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!open) show();
        else if (event.altKey && key === 'ArrowUp') choose(active);
        else if (!event.altKey) {
          const step = key === 'ArrowDown' ? 1 : -1;
          active = Math.min(options.length - 1, Math.max(0, active + step));
        }
        return;
      }
      case 'Home':
      case 'End':
        event.preventDefault();
        if (!open) show();
        active = key === 'Home' ? 0 : options.length - 1;
        return;
      default:
        if (key.length !== 1 || key === ' ' || event.altKey || event.ctrlKey || event.metaKey) {
          return;
        }
        event.preventDefault();
        if (!open) show();
        searchOption(key, event.timeStamp);
    }
  }
</script>

<svelte:window onpointerdowncapture={onOutsidePointer} />

<span class="filter-select" class:chip bind:this={root}>
  <button
    type="button"
    role="combobox"
    class="select-trigger"
    aria-label={label}
    aria-describedby={`${id}-value`}
    aria-controls={open ? listId : undefined}
    aria-expanded={open}
    aria-activedescendant={open && active >= 0 && active < options.length
      ? optionId(active)
      : undefined}
    bind:this={trigger}
    onclick={() => {
      if (open) open = false;
      else {
        trigger.focus({ preventScroll: true });
        show();
      }
    }}
    onblur={() => (open = false)}
    onkeydown={onKeydown}
  >
    <span class="value" id={`${id}-value`}>{options[selected]?.label}</span>
    <span class="chevron" aria-hidden="true"><Icon name="chevron" size={16} /></span>
  </button>
  {#if open}
    <div class="options-popover" popover="manual" bind:this={popup}>
      <MenuPanel id={listId} role="listbox" aria-label={label} class="filter-options">
        {#each options as option, index (index)}
          <MenuItem
            id={optionId(index)}
            role="option"
            aria-selected={index === selected}
            tabindex={-1}
            class={index === active ? 'active-option' : ''}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => {
              trigger.focus({ preventScroll: true });
              choose(index);
            }}
          >
            <span class="check" aria-hidden="true">{index === selected ? '✓' : ''}</span>
            <span class="option-label">{option.label}</span>
          </MenuItem>
        {/each}
      </MenuPanel>
    </div>
  {/if}
</span>

<style>
  .filter-select {
    display: grid;
    min-width: 0;
    width: 100%;
  }

  .select-trigger {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    width: 100%;
    min-width: 0;
    height: var(--dims-select-standard-h);
    padding: 0 var(--dims-select-standard-pad-x);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-select-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-select-standard-font-size);
    font-weight: var(--dims-select-font-weight);
    text-align: start;
    cursor: pointer;
  }

  .chip .select-trigger {
    height: var(--dims-field-filter-h);
  }

  .select-trigger:hover,
  .select-trigger[aria-expanded='true'] {
    background: var(--dims-soft);
  }

  .value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chevron {
    display: inline-flex;
    flex: none;
    color: var(--dims-ink-muted);
  }

  .select-trigger[aria-expanded='true'] .chevron {
    transform: rotate(180deg);
  }

  .options-popover {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    overflow: visible;
    color: inherit;
    z-index: 30;
  }

  .options-popover :global(.filter-options) {
    max-height: inherit;
    overflow: auto;
  }

  .options-popover :global(.active-option) {
    background: var(--dims-soft);
  }

  .check {
    flex: 0 0 1em;
  }

  .option-label {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  @media (max-width: 767px) {
    .select-trigger {
      min-height: var(--dims-field-h);
    }

    .chip .select-trigger {
      height: 26px;
      min-height: 26px;
      padding: 4px 8px;
      border-color: var(--dims-line);
      border-radius: 999px;
      background: var(--dims-soft);
      color: var(--dims-body);
      font-size: 11px;
      line-height: 1.45;
    }

    .chip .select-trigger::after {
      content: '';
      position: absolute;
      inset: -9px 0;
    }
  }

  :global(html[data-device='phone']) .select-trigger {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .chip .select-trigger {
    height: 26px;
    min-height: 26px;
    padding: 4px 8px;
    border-color: var(--dims-line);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: 11px;
    line-height: 1.45;
  }

  :global(html[data-device='phone']) .chip .select-trigger::after {
    content: '';
    position: absolute;
    inset: -9px 0;
  }
</style>
