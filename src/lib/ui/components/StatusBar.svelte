<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Icon from './Icon.svelte';
  import { app } from '../state/app.svelte.js';
  import { openDeviceChangePrompt } from '../state/device-change.svelte.js';
  import { installGuide } from '../state/pwa.svelte.js';
  import { formatInterval } from '../format.js';
  import { loginHrefWithNext, syncDisplay } from '../shell.js';
  import { COMMON_BANNER_LINKS, settingsTabHref } from '../states.js';

  let {
    compact = false,
    variant = 'inline',
    iconOnly = false
  }: {
    compact?: boolean;
    variant?: 'inline' | 'sidebar' | 'header';
    iconOnly?: boolean;
  } = $props();

  const display = $derived(
    syncDisplay({
      state: app.status.state,
      online: app.online,
      pending: app.status.pending,
      mediaPending: app.status.mediaPending,
      lastSyncedAt: app.status.lastSyncedAt
    })
  );

  const iconName = $derived.by(() => {
    if (app.status.state === 'syncing') return 'sync';
    if (display.tone === 'review') return 'cloud-check';
    return 'clock';
  });

  const accessibleLabel = $derived(iconOnly ? `${display.title}. ${display.meta}` : undefined);
  const showInstallLink = $derived(
    !installGuide.standalone && ((variant === 'sidebar' && !iconOnly) || variant === 'header')
  );
  const installHref = $derived(
    `${settingsTabHref(resolve('/(local)/settings'), COMMON_BANNER_LINKS.clockSkew.tab)}#install-guide`
  );

  async function activate(): Promise<void> {
    const state = app.status.state;
    if (state === 'auth_required' || state === 'device_revoked') {
      const current =
        typeof window === 'undefined'
          ? '/'
          : `${window.location.pathname}${window.location.search}`;
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- query string next
      await goto(loginHrefWithNext(resolve('/login'), current));
      return;
    }
    if (state === 'device_changed') {
      await openDeviceChangePrompt();
      return;
    }
    if (state === 'upgrade_required') {
      app.showUpgradeNotice();
      return;
    }
    await app.syncNow();
  }
</script>

<div class="status-wrap" class:header-wrap={variant === 'header'}>
  <button
    type="button"
    class="status {display.tone}"
    class:compact
    class:sidebar={variant === 'sidebar'}
    class:header={variant === 'header'}
    class:icon-only={iconOnly}
    aria-label={accessibleLabel}
    title={iconOnly ? `${display.title} · ${display.meta}` : undefined}
    onclick={activate}
  >
    <Icon name={iconName} size={variant === 'sidebar' ? 18 : 16} />
    {#if iconOnly}
      <span class="visually-hidden">{display.title} · {display.meta}</span>
    {:else if variant === 'sidebar'}
      <span class="shell-lines">
        <span class="title">{display.title}</span>
        <span class="meta">{display.meta}</span>
      </span>
    {:else if variant === 'header'}
      <span class="title">{display.title}</span>
      {#if app.status.pending > 0}
        <span class="title">· 미전송 {app.status.pending}건</span>
      {/if}
    {:else}
      <span class="text">{display.title}</span>
      {#if !compact && app.status.clockSkewWarning}
        <span class="skew" title="기기 시계 확인">
          시계 오차 {formatInterval(Math.abs(app.status.clockSkewMs))}
        </span>
      {/if}
    {/if}
  </button>
  {#if showInstallLink}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- dynamic settings anchor -->
    <a class="install-link" href={installHref}>설치 안내</a>
  {/if}
</div>

<style>
  .status-wrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    min-width: 0;
  }

  .header-wrap {
    flex-direction: row;
    align-items: center;
    width: auto;
    gap: 4px;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 36px;
    padding: 0 var(--dims-space-1);
    border: 1px solid transparent;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    text-align: left;
    min-width: 0;
  }

  .status:hover {
    background: var(--dims-soft);
  }

  .text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .review {
    color: var(--dims-review);
  }

  .warning {
    color: var(--dims-learning);
  }

  .danger {
    color: var(--dims-danger);
  }

  .learning {
    color: var(--dims-learning);
  }

  .skew {
    color: var(--dims-danger);
  }

  .compact {
    min-height: 28px;
    justify-content: center;
  }

  .sidebar {
    align-items: flex-start;
    gap: var(--dims-space-1);
    padding: var(--dims-space-1);
    min-height: 44px;
  }

  .shell-lines {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .sidebar .title {
    color: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    line-height: 1.3;
  }

  .meta {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.3;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header {
    width: auto;
    min-height: 32px;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    padding: 0 4px;
    flex: 0 0 auto;
    max-width: 60%;
  }

  .header .title {
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .icon-only {
    width: 36px;
    min-height: 36px;
    padding: 0;
    justify-content: center;
  }

  .install-link {
    align-self: flex-start;
    padding: 0 var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    text-decoration: underline;
    white-space: nowrap;
  }

  .header-wrap .install-link {
    align-self: center;
  }
</style>
