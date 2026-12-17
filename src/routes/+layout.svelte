<script lang="ts">
  import '#lib/ui/styles/tokens.css';
  import '#lib/ui/styles/base.css';
  import '#lib/ui/styles/card-base.css';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import AppNav from '#lib/ui/components/AppNav.svelte';
  import MobileHeader from '#lib/ui/components/MobileHeader.svelte';
  import AlertBanner from '#lib/ui/components/AlertBanner.svelte';
  import UpgradeRequiredModal from '#lib/ui/components/UpgradeRequiredModal.svelte';
  import DeviceChangeDialog from '#lib/ui/components/DeviceChangeDialog.svelte';
  import Toast from '#lib/ui/components/Toast.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { deviceChange } from '#lib/ui/state/device-change.svelte.js';
  import { homeState } from '#lib/ui/state/home.svelte.js';
  import { backupWarning } from '#lib/ui/state/backup-warning.svelte.js';
  import { installGuide, pwaUpdate } from '#lib/ui/state/pwa.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import { detectDevice } from '#lib/ui/device.js';
  import { formatInterval } from '#lib/ui/format.js';
  import { backupWarningMessage, updateBannerContent } from '#lib/ui/pwa.js';
  import { COMMON_BANNER_LINKS } from '#lib/ui/states.js';
  import { hrefSuffix } from '#lib/ui/paths.js';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  let phone = $state(false);
  let mounted = $state(false);

  const path = $derived(page.url.pathname);
  const isLogin = $derived(path === '/login');
  const isStudy = $derived(path.startsWith('/study'));
  // H 2절: phone P09 list uses its own top bar (bottom tabs stay); edit sub-screens hide both.
  const isNoteTypes = $derived(path.startsWith('/note-types'));
  const isNoteTypeEdit = $derived(path.startsWith('/note-types/'));
  const showNav = $derived(mounted && !isLogin && !isStudy);
  const isHome = $derived(path === '/');
  const showClockSkew = $derived(mounted && !isLogin && app.status.clockSkewWarning);
  const showLimitWarning = $derived(mounted && !isLogin && isHome && homeState.limitWarning);
  const showUpdateBanner = $derived(mounted && !isLogin && pwaUpdate.waiting);
  const updateContent = $derived(updateBannerContent(app.status.pending, app.status.mediaPending));
  const backupKind = $derived(backupWarning.kind);
  const showBackupWarning = $derived(mounted && !isLogin && app.online && backupKind !== null);
  const clockSkewHref = resolve(
    `/(local)/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.clockSkew.tab } })}`
  );
  const limitWarningHref = resolve(
    `/(local)/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.limitWarning.tab } })}`
  );
  const backupHref = resolve(
    `/(local)/settings${hrefSuffix({ query: { tab: COMMON_BANNER_LINKS.backup.tab } })}`
  );
  const showMobileHeader = $derived(showNav && phone && !isNoteTypes);

  function updateDevice(): void {
    phone = detectDevice() === 'phone';
    document.documentElement.dataset.device = phone ? 'phone' : 'desktop';
  }

  onMount(() => {
    mounted = true;
    updateDevice();
    app.init();
    pwaUpdate.start();
    installGuide.init();
    backupWarning.start();
    if (!isLogin) {
      void getRuntime()
        .start()
        .then((work) => {
          if (work) {
            deviceChange.show({ pending: work.pending, mediaPending: work.mediaPending });
          }
        });
    }
    window.addEventListener('resize', updateDevice);
    return () => {
      window.removeEventListener('resize', updateDevice);
      delete document.documentElement.dataset.device;
    };
  });
</script>

<svelte:head>
  <title>Dims</title>
</svelte:head>

<div class="app" class:phone>
  {#if showNav && !phone}
    <AppNav {phone} />
  {/if}

  {#if showMobileHeader}
    <MobileHeader />
  {/if}

  <main class="content" class:with-nav={showNav && !phone}>
    {#if showUpdateBanner || showClockSkew || showLimitWarning || showBackupWarning}
      <div class="global-banner">
        {#if showUpdateBanner}
          <AlertBanner inline tone="neutral" icon="sync">
            {updateContent.message}
            {#snippet action()}
              {#if updateContent.hasPending}
                <button
                  type="button"
                  class="banner-button"
                  disabled={pwaUpdate.applying}
                  onclick={() => void app.syncNow()}
                >
                  {updateContent.syncLabel}
                </button>
              {/if}
              <button
                type="button"
                class="banner-button"
                disabled={pwaUpdate.applying}
                onclick={() => void pwaUpdate.applyUpdate()}
              >
                {updateContent.refreshLabel}
              </button>
            {/snippet}
          </AlertBanner>
        {/if}
        {#if showClockSkew}
          <AlertBanner inline tone="warning" icon="clock" title="기기 시계를 확인하세요">
            <span>
              · 서버 시각과 {formatInterval(Math.abs(app.status.clockSkewMs))} 차이납니다.
            </span>
            {#snippet action()}
              <a class="banner-link" href={clockSkewHref}>
                {COMMON_BANNER_LINKS.clockSkew.label}
              </a>
            {/snippet}
          </AlertBanner>
        {/if}
        {#if showLimitWarning}
          <AlertBanner
            inline
            tone="neutral"
            icon="alert"
            title="복습이 밀려 있습니다. 신규 카드를 잠시 멈추세요"
          >
            {#snippet action()}
              <a class="banner-link" href={limitWarningHref}>
                {COMMON_BANNER_LINKS.limitWarning.label}
              </a>
            {/snippet}
          </AlertBanner>
        {/if}
        {#if showBackupWarning && backupKind}
          <AlertBanner inline tone="warning" icon="alert" title="백업을 확인하세요">
            <span>· {backupWarningMessage(backupKind)}</span>
            {#snippet action()}
              <a class="banner-link" href={backupHref}>
                {COMMON_BANNER_LINKS.backup.label}
              </a>
            {/snippet}
          </AlertBanner>
        {/if}
      </div>
    {/if}
    {@render children()}
  </main>

  {#if showNav && phone && !isNoteTypeEdit}
    <AppNav {phone} />
  {/if}
</div>

<Toast />
<DeviceChangeDialog />

{#if mounted && !isLogin && (app.status.state === 'upgrade_required' || app.upgradeNoticeOpen)}
  <UpgradeRequiredModal
    pendingChanges={app.status.pending}
    pendingMedia={app.status.mediaPending}
  />
{/if}

<style>
  .app {
    display: flex;
    min-height: 100dvh;
    background: var(--dims-paper);
  }

  .app.phone {
    flex-direction: column;
  }

  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .global-banner {
    padding: var(--dims-space-2) var(--dims-page-pad-x) 0;
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
    width: 100%;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .banner-link {
    color: inherit;
    font-size: var(--dims-banner-action-font-size);
    font-weight: var(--dims-banner-action-font-weight);
    line-height: var(--dims-banner-action-line-height);
    white-space: nowrap;
  }

  .banner-link:hover {
    text-decoration: underline;
  }

  .banner-button {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: var(--dims-banner-action-font-size);
    font-weight: var(--dims-banner-action-font-weight);
    line-height: var(--dims-banner-action-line-height);
    white-space: nowrap;
    cursor: pointer;
  }

  .banner-button:hover:not(:disabled) {
    text-decoration: underline;
  }

  .banner-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .global-banner {
      padding: var(--dims-space-2) var(--dims-space-3) 0;
    }
  }

  @media (max-width: 767px) {
    .global-banner {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }
  }

  :global(html[data-device='phone']) .global-banner {
    padding: var(--dims-space-2) var(--dims-space-2) 0;
  }
</style>
