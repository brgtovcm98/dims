<script lang="ts">
  import '#lib/ui/styles/tokens.css';
  import '#lib/ui/styles/base.css';
  import '#lib/ui/styles/card-base.css';
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import AppNav from '#lib/ui/components/AppNav.svelte';
  import MobileHeader from '#lib/ui/components/MobileHeader.svelte';
  import AlertBanner from '#lib/ui/components/AlertBanner.svelte';
  import Button from '#lib/ui/components/Button.svelte';
  import Toast from '#lib/ui/components/Toast.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import { detectDevice } from '#lib/ui/device.js';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();

  let phone = $state(false);
  let mounted = $state(false);

  const path = $derived(page.url.pathname);
  const isLogin = $derived(path === '/login');
  const isProbe = $derived(path.startsWith('/m0'));
  const isStudy = $derived(path.startsWith('/study'));
  // H 2절: phone P09 edit sub-screens hide the bottom tabs and shell header.
  const isNoteTypeEdit = $derived(path.startsWith('/note-types/'));
  const showNav = $derived(mounted && !isLogin && !isProbe && !isStudy);
  const showMobileHeader = $derived(showNav && phone && !isNoteTypeEdit);

  function updateDevice(): void {
    phone = detectDevice() === 'phone';
  }

  onMount(() => {
    mounted = true;
    updateDevice();
    app.init();
    if (!isLogin && !isProbe) {
      getRuntime().start();
    }
    window.addEventListener('resize', updateDevice);
    return () => window.removeEventListener('resize', updateDevice);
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
    {#if mounted && !isLogin && !isProbe && app.status.clockSkewWarning}
      <div class="global-banner">
        <AlertBanner tone="alert" title="기기 시계를 확인하세요">
          서버 시각과 5분 이상 차이가 있습니다. 복습 시각이 어긋날 수 있습니다.
        </AlertBanner>
      </div>
    {/if}
    {@render children()}
  </main>

  {#if showNav && phone && !isNoteTypeEdit}
    <AppNav {phone} />
  {/if}
</div>

<Toast />

{#if mounted && !isLogin && !isProbe && app.status.state === 'upgrade_required'}
  <div class="blocker" role="alertdialog" aria-modal="true" aria-labelledby="upgrade-title">
    <div class="blocker-card">
      <h2 id="upgrade-title">앱 업데이트 필요</h2>
      <p class="muted">
        서버의 동기화 프로토콜이 바뀌었습니다. 미전송 데이터는 보존되어 있으니 새로고침해 주세요.
      </p>
      <Button variant="primary" onclick={() => window.location.reload()}>새로고침</Button>
    </div>
  </div>
{/if}

<style>
  .app {
    display: flex;
    min-height: 100dvh;
    background: var(--dims-canvas);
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
    padding: var(--dims-space-2) var(--dims-space-4) 0;
    max-width: 1120px;
    width: 100%;
    margin: 0 auto;
  }

  .blocker {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    background: var(--dims-canvas);
    padding: var(--dims-space-2);
  }

  .blocker-card {
    max-width: 420px;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    padding: var(--dims-space-3);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  @media (max-width: 767px) {
    .global-banner {
      padding: var(--dims-space-2) var(--dims-space-2) 0;
    }
  }
</style>
