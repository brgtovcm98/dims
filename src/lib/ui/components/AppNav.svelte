<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Badge from './Badge.svelte';
  import BrandMark from './BrandMark.svelte';
  import Icon from './Icon.svelte';
  import StatusBar from './StatusBar.svelte';
  import { getRuntime } from '../runtime.js';
  import {
    formatReviewBadge,
    readSidebarCollapsed,
    reviewCountAriaLabel,
    writeSidebarCollapsed
  } from '../shell.js';
  import { countReviewPendingNotes } from '../notes/review-count.js';

  let { phone }: { phone: boolean } = $props();
  let reviewCount = $state(0);
  let collapsed = $state(readSidebarCollapsed());

  const homeHref = resolve('/(local)');
  const addHref = resolve('/(local)/notes/new');
  const notesHref = resolve('/(local)/notes');
  const settingsHref = resolve('/(local)/settings');

  const items = [
    { id: 'home', href: homeHref, label: '홈', icon: 'home' as const },
    { id: 'add', href: addHref, label: '추가', icon: 'plus' as const },
    { id: 'notes', href: notesHref, label: '노트', icon: 'notes' as const },
    { id: 'settings', href: settingsHref, label: '설정', icon: 'settings' as const }
  ];

  const sidebarItems = [
    { id: 'home', href: homeHref, label: '홈', icon: 'home' as const },
    { id: 'notes', href: notesHref, label: '노트', icon: 'notes' as const },
    { id: 'settings', href: settingsHref, label: '설정', icon: 'settings' as const }
  ];
  const badgeText = $derived(formatReviewBadge(reviewCount));
  const notesLabel = $derived(reviewCountAriaLabel(reviewCount));

  function active(href: string): boolean {
    const path = page.url.pathname;
    if (href === '/') return path === '/';
    if (href === '/notes/new') return path === '/notes/new';
    if (href === '/notes') {
      return path === '/notes' || (path.startsWith('/notes/') && path !== '/notes/new');
    }
    if (href === '/settings') {
      return (
        path === '/settings' ||
        path.startsWith('/settings/') ||
        path === '/import' ||
        path.startsWith('/import/') ||
        path.startsWith('/note-types/')
      );
    }
    return path === href;
  }

  async function loadReviewCount(): Promise<void> {
    // Shared indexed count query over alive draft/pending_delete notes; excludes
    // deleted rows without loading rows into memory (H 2절, J 2절).
    reviewCount = await countReviewPendingNotes(getRuntime().db);
  }

  function toggleSidebar(): void {
    collapsed = !collapsed;
    writeSidebarCollapsed(collapsed);
  }

  onMount(() => {
    void loadReviewCount();
    return getRuntime().bus.subscribe((message) => {
      if (message.tables.includes('note')) void loadReviewCount();
    });
  });
</script>

{#if phone}
  <nav class="bottom" aria-label="주요 메뉴">
    <div class="tabs">
      {#each items as item (item.id)}
        <a
          href={item.href}
          class:active={active(item.href)}
          aria-current={active(item.href) ? 'page' : undefined}
          aria-label={item.id === 'notes' ? notesLabel : undefined}
        >
          <span class="icon-wrap">
            <Icon name={item.icon} size={21} />
            {#if item.id === 'notes' && badgeText}
              <span class="badge-wrap" aria-hidden="true">
                <Badge label={badgeText} tone="active" small />
              </span>
            {/if}
          </span>
          <span>{item.label}</span>
        </a>
      {/each}
    </div>
  </nav>
{:else}
  <aside class="sidebar" class:collapsed>
    <div class="sidebar-head">
      <div class="brand">
        <BrandMark />
        {#if !collapsed}<span class="brand-name">Dims</span>{/if}
      </div>
      <button
        type="button"
        class="collapse-button"
        aria-expanded={!collapsed}
        aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
        title={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
        onclick={toggleSidebar}
      >
        <Icon name="panel" />
      </button>
    </div>
    <a
      class="cta"
      href={addHref}
      aria-label="노트 추가"
      title={collapsed ? '노트 추가' : undefined}
    >
      <Icon name="plus" />
      {#if !collapsed}<span>노트 추가</span>{/if}
    </a>
    <nav class="links" aria-label="주요 메뉴">
      {#each sidebarItems as item (item.id)}
        <a
          href={item.href}
          class:active={active(item.href)}
          aria-current={active(item.href) ? 'page' : undefined}
          aria-label={collapsed || item.id === 'notes'
            ? item.id === 'notes'
              ? notesLabel
              : item.label
            : undefined}
          title={collapsed ? (item.id === 'notes' ? notesLabel : item.label) : undefined}
        >
          <Icon name={item.icon} />
          {#if !collapsed}<span class="link-label">{item.label}</span>{/if}
          {#if item.id === 'notes' && badgeText}
            <Badge label={badgeText} />
          {/if}
        </a>
      {/each}
    </nav>
    <div class="spacer"></div>
    <div class="status-block">
      <StatusBar variant="sidebar" iconOnly={collapsed} />
    </div>
  </aside>
{/if}

<style>
  .sidebar {
    position: sticky;
    top: 0;
    height: 100dvh;
    width: var(--dims-sidebar-w);
    padding: var(--dims-space-2) 14px;
    border-right: 1px solid var(--dims-line);
    background: var(--dims-canvas);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
    box-sizing: border-box;
  }

  .sidebar.collapsed {
    width: 64px;
    padding-left: var(--dims-space-1);
    padding-right: var(--dims-space-1);
  }

  .sidebar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding: 0 4px var(--dims-space-1);
    min-height: 36px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
    font-size: var(--dims-text-lg);
    font-weight: 750;
  }

  .brand-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .collapse-button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    flex: 0 0 auto;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .collapse-button:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .sidebar.collapsed .sidebar-head {
    flex-direction: column;
    gap: var(--dims-space-1);
    padding: 0 0 var(--dims-space-1);
  }

  .cta {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
  }

  .sidebar.collapsed .cta {
    justify-content: center;
    padding: 0;
  }

  .links {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .links a {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: 42px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius);
    background: transparent;
    color: var(--dims-body);
    font-size: var(--dims-text-md);
    font-weight: var(--dims-font-weight-medium);
    text-align: left;
    min-width: 0;
  }

  .links a:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .links a.active {
    background: var(--dims-active);
    color: var(--dims-ink);
    font-weight: var(--dims-font-weight-bold);
  }

  .link-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sidebar.collapsed .links a {
    justify-content: center;
    padding: 0;
  }

  .spacer {
    flex: 1;
  }

  .status-block {
    height: 76px;
    margin: 0 7px 0 8px;
    border-top: 1px solid var(--dims-line);
    padding-top: var(--dims-space-1);
  }

  .sidebar.collapsed .status-block {
    display: flex;
    justify-content: center;
    height: auto;
    margin: 0;
  }

  .bottom {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    background: var(--dims-paper);
    border-top: 1px solid var(--dims-line);
    padding-bottom: env(safe-area-inset-bottom);
  }

  .tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    min-height: 56px;
  }

  .tabs a {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 11px;
    font-weight: var(--dims-tabs-underline-font-weight);
    color: var(--dims-ink-muted);
    min-height: 52px;
  }

  .tabs a.active {
    color: var(--dims-ink);
    font-weight: var(--dims-font-weight-bold);
  }

  .icon-wrap {
    position: relative;
    display: inline-flex;
  }

  .badge-wrap {
    position: absolute;
    top: -6px;
    left: 10px;
    display: inline-flex;
  }

  :global(.bottom .tabs .badge) {
    min-width: 17px;
    height: 17px;
    padding: 0 4px;
    border-radius: var(--dims-radius);
  }

  :global(.sidebar .links .badge) {
    min-width: 24px;
    height: 22px;
    border-radius: var(--dims-radius);
    font-weight: var(--dims-font-weight-bold);
  }

  :global(.sidebar.collapsed .links .badge) {
    display: none;
  }

  @media (max-width: 359px) {
    .tabs a {
      font-size: 10px;
    }
  }
</style>
