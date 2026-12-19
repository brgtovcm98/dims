<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import MenuPanel from './MenuPanel.svelte';

  let {
    label,
    align = 'right',
    border = 'default',
    class: className = '',
    triggerClass = '',
    menuClass = '',
    title,
    open = $bindable(false),
    onopen,
    onclose,
    trigger,
    children
  }: {
    label: string;
    align?: 'right' | 'left';
    border?: 'default' | 'line';
    class?: string;
    triggerClass?: string;
    menuClass?: string;
    title?: string;
    open?: boolean;
    onopen?: (elements: { trigger: HTMLButtonElement; menu: HTMLElement }) => void;
    onclose?: () => void;
    trigger: Snippet;
    children: Snippet<[{ close: (restoreFocus?: boolean) => void }]>;
  } = $props();

  let triggerEl = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const menuId = `popup-menu-${Math.random().toString(36).slice(2, 9)}`;
  let openEdge: 'first' | 'last' = 'first';
  let openSeq = 0;
  let openActive = false;

  function items(): HTMLElement[] {
    if (!menu) return [];
    return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
      (item) => !item.matches(':disabled, [aria-disabled="true"]')
    );
  }

  async function animateOpen(): Promise<void> {
    const seq = ++openSeq;
    await tick();
    if (seq !== openSeq || !open) return;
    if (triggerEl && menu) onopen?.({ trigger: triggerEl, menu });
    await tick();
    if (seq !== openSeq || !open) return;
    const list = items();
    const target = openEdge === 'last' ? list[list.length - 1] : list[0];
    target?.focus();
  }

  $effect(() => {
    if (open) {
      if (!openActive) {
        openActive = true;
        void animateOpen();
      }
    } else if (openActive) {
      openActive = false;
      openSeq += 1;
      onclose?.();
    }
  });

  $effect(() => {
    return () => {
      if (openActive) {
        openActive = false;
        openSeq += 1;
        onclose?.();
      }
    };
  });

  function showMenu(edge: 'first' | 'last' = 'first'): void {
    openEdge = edge;
    open = true;
  }

  async function hideMenu(restoreFocus: boolean): Promise<void> {
    if (!open) return;
    open = false;
    if (restoreFocus) {
      await tick();
      triggerEl?.focus();
    }
  }

  function close(restoreFocus = false): void {
    void hideMenu(restoreFocus);
  }

  function toggleMenu(): void {
    if (open) void hideMenu(false);
    else showMenu();
  }

  function onTriggerKeydown(event: KeyboardEvent): void {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void hideMenu(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      showMenu('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      showMenu('last');
    }
  }

  function onMenuKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const editable =
      target instanceof HTMLElement &&
      target.matches('input, textarea, select') &&
      Boolean(menu?.contains(target));
    if (editable) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void hideMenu(true);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void hideMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      void hideMenu(false);
      return;
    }
    const list = items();
    if (list.length === 0) {
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        event.preventDefault();
      }
      return;
    }
    const current = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      list[(current + 1) % list.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      list[(current - 1 + list.length) % list.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      list[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      list[list.length - 1]?.focus();
    }
  }

  function onWindowClick(event: MouseEvent): void {
    if (!open) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (triggerEl?.contains(target) || menu?.contains(target)) return;
    void hideMenu(false);
  }
</script>

<svelte:window onclick={onWindowClick} />

<div class="popup-menu {className}">
  <button
    type="button"
    class="menu-trigger {triggerClass}"
    bind:this={triggerEl}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={menuId}
    aria-label={label}
    {title}
    onclick={toggleMenu}
    onkeydown={onTriggerKeydown}
  >
    {@render trigger()}
  </button>
  {#if open}
    <div class="menu-pop {menuClass}" class:align-left={align === 'left'} bind:this={menu}>
      <MenuPanel
        {border}
        id={menuId}
        role="menu"
        aria-label={label}
        tabindex={-1}
        onkeydown={onMenuKeydown}
      >
        {@render children({ close })}
      </MenuPanel>
    </div>
  {/if}
</div>

<style>
  .popup-menu {
    position: relative;
  }

  .menu-trigger {
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
  }

  .menu-pop.align-left {
    left: 0;
    right: auto;
  }
</style>
