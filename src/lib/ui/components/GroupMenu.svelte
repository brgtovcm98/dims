<script lang="ts">
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';

  let {
    groupName,
    studyHref,
    onrename
  }: {
    groupName: string;
    studyHref: string;
    onrename: () => void;
  } = $props();

  let open = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const menuId = `group-menu-${Math.random().toString(36).slice(2, 9)}`;

  function items(): HTMLElement[] {
    return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
  }

  async function showMenu(edge: 'first' | 'last' = 'first'): Promise<void> {
    open = true;
    await tick();
    const list = items();
    (edge === 'last' ? list[list.length - 1] : list[0])?.focus();
  }

  async function hideMenu(restoreFocus: boolean): Promise<void> {
    if (!open) return;
    open = false;
    if (restoreFocus) {
      await tick();
      trigger?.focus();
    }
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
    const list = items();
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
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void hideMenu(true);
    } else if (event.key === 'Tab') {
      void hideMenu(false);
    }
  }

  function onWindowClick(event: MouseEvent): void {
    if (!open) return;
    const target = event.target as Node | null;
    if (target && (trigger?.contains(target) || menu?.contains(target))) return;
    void hideMenu(false);
  }
</script>

<svelte:window onclick={onWindowClick} />

<div class="group-menu">
  <button
    type="button"
    class="menu-trigger"
    bind:this={trigger}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={menuId}
    aria-label={`${groupName} 그룹 메뉴`}
    onclick={toggleMenu}
    onkeydown={onTriggerKeydown}
  >
    <Icon name="more" />
  </button>
  {#if open}
    <div
      class="menu-pop"
      id={menuId}
      role="menu"
      aria-label={`${groupName} 그룹 메뉴`}
      tabindex="-1"
      bind:this={menu}
      onkeydown={onMenuKeydown}
    >
      <!-- eslint-disable svelte/no-navigation-without-resolve -- href is resolved by the parent -->
      <a class="menu-item" role="menuitem" href={studyHref} onclick={() => void hideMenu(false)}>
        <Icon name="play" />
        <span>그룹 학습</span>
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <button
        type="button"
        class="menu-item"
        role="menuitem"
        onclick={() => {
          void hideMenu(false);
          onrename();
        }}
      >
        <Icon name="pencil" />
        <span>그룹 이름 변경</span>
      </button>
    </div>
  {/if}
</div>

<style>
  .group-menu {
    position: relative;
    display: inline-flex;
  }

  .menu-trigger {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .menu-trigger:hover,
  .menu-trigger[aria-expanded='true'] {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    min-width: 176px;
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
    min-height: 40px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink);
    text-align: left;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .menu-item:hover,
  .menu-item:focus-visible {
    background: var(--dims-soft);
  }

  .menu-item :global(svg) {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }
</style>
