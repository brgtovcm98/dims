<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import MenuPanel from './MenuPanel.svelte';

  let {
    label,
    align = 'right',
    border = 'default',
    class: className = '',
    trigger,
    children
  }: {
    label: string;
    align?: 'right' | 'left';
    border?: 'default' | 'line';
    class?: string;
    trigger: Snippet;
    children: Snippet<[{ close: (restoreFocus?: boolean) => void }]>;
  } = $props();

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const menuId = `popup-menu-${Math.random().toString(36).slice(2, 9)}`;

  function items(): HTMLElement[] {
    if (!menu) return [];
    return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(
      (item) => !item.matches(':disabled, [aria-disabled="true"]')
    );
  }

  async function showMenu(edge: 'first' | 'last' = 'first'): Promise<void> {
    open = true;
    await tick();
    const list = items();
    const target = edge === 'last' ? list[list.length - 1] : list[0];
    target?.focus();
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
    else void showMenu();
  }

  function onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      void showMenu('first');
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      void showMenu('last');
    }
  }

  function onMenuKeydown(event: KeyboardEvent): void {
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
    if (target && (triggerEl?.contains(target) || menu?.contains(target))) return;
    void hideMenu(false);
  }
</script>

<svelte:window onclick={onWindowClick} />

<div class="popup-menu {className}">
  <button
    type="button"
    class="menu-trigger"
    bind:this={triggerEl}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={menuId}
    aria-label={label}
    onclick={toggleMenu}
    onkeydown={onTriggerKeydown}
  >
    {@render trigger()}
  </button>
  {#if open}
    <div class="menu-pop" class:align-left={align === 'left'} bind:this={menu}>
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
