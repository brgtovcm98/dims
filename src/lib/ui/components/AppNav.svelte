<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- P04/P07 routes are owned by t3g */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import Icon from './Icon.svelte';
  import StatusBar from './StatusBar.svelte';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';

  let { phone }: { phone: boolean } = $props();
  let badge = $state(0);

  const items = [
    { href: '/', label: '홈', icon: 'home' as const },
    { href: '/notes/new', label: '추가', icon: 'plus' as const },
    { href: '/notes', label: '노트', icon: 'notes' as const, badge: true },
    { href: '/settings', label: '설정', icon: 'settings' as const }
  ];

  const active = (href: string): boolean =>
    href === '/'
      ? page.url.pathname === '/'
      : href === '/notes'
        ? page.url.pathname === '/notes' ||
          (page.url.pathname.startsWith('/notes/') && page.url.pathname !== '/notes/new')
        : page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);

  async function loadBadge(): Promise<void> {
    const db = getRuntime().db;
    badge = await db.note
      .filter(
        (note) =>
          note.deleted_at === null && (note.status === 'draft' || note.status === 'pending_delete')
      )
      .count();
  }

  onMount(() => {
    void loadBadge();
    return getRuntime().bus.subscribe((message) => {
      if (message.tables.includes('note')) void loadBadge();
    });
  });
</script>

{#if phone}
  <nav class="bottom" aria-label="주요 메뉴">
    <div class="mobile-status"><StatusBar compact /></div>
    <div class="tabs">
      {#each items as item (item.href)}
        <a
          href={item.href}
          class:active={active(item.href)}
          aria-current={active(item.href) ? 'page' : undefined}
        >
          <span class="icon-wrap">
            <Icon name={item.icon} size={20} />
            {#if item.badge && badge > 0}<span class="badge">
                {badge > 99 ? '99+' : badge}
              </span>{/if}
          </span>
          <span>{item.label}</span>
        </a>
      {/each}
    </div>
  </nav>
{:else}
  <aside class="sidebar">
    <div class="brand">Dims</div>
    <a class="cta" href="/notes/new"><Icon name="plus" /> 노트 추가</a>
    <nav class="links" aria-label="주요 메뉴">
      {#each items as item (item.href)}
        {#if item.href !== '/notes/new'}
          <a
            href={item.href}
            class:active={active(item.href)}
            aria-current={active(item.href) ? 'page' : undefined}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
            {#if item.badge && badge > 0}<span class="badge">
                {badge > 99 ? '99+' : badge}
              </span>{/if}
          </a>
        {/if}
      {/each}
    </nav>
    <div class="spacer"></div>
    <button type="button" class="theme" onclick={() => app.cycleTheme()}>
      <Icon name="settings" />
      <span>
        테마: {app.theme === 'system' ? '시스템' : app.theme === 'light' ? '밝게' : '어둡게'}
      </span>
    </button>
    <StatusBar />
  </aside>
{/if}

<style>
  .sidebar {
    position: sticky;
    top: 0;
    height: 100dvh;
    width: var(--dims-sidebar-w);
    padding: var(--dims-space-2) 12px;
    border-right: 1px solid var(--dims-border);
    background: var(--dims-paper);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
  }

  .brand {
    font-size: var(--dims-text-lg);
    font-weight: 750;
    padding: 0 8px var(--dims-space-1);
  }

  .cta {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .links {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .links a,
  .theme {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: 40px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    text-align: left;
  }

  .links a:hover,
  .theme:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .links a.active {
    background: var(--dims-active);
    color: var(--dims-ink);
    font-weight: 650;
  }

  .badge {
    margin-left: auto;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--dims-danger);
    color: #fff;
    font-size: 11px;
    line-height: 20px;
    text-align: center;
  }

  .spacer {
    flex: 1;
  }

  .bottom {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    background: var(--dims-paper);
    border-top: 1px solid var(--dims-border);
    padding-bottom: env(safe-area-inset-bottom);
  }

  .mobile-status {
    padding: 2px 8px;
    border-bottom: 1px solid var(--dims-border);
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
    color: var(--dims-ink-muted);
    min-height: 52px;
  }

  .tabs a.active {
    color: var(--dims-ink);
    font-weight: 650;
  }

  .icon-wrap {
    position: relative;
    display: inline-flex;
  }

  .icon-wrap .badge {
    position: absolute;
    top: -6px;
    left: 10px;
    margin: 0;
  }

  @media (max-width: 359px) {
    .tabs a {
      font-size: 10px;
    }
  }
</style>
