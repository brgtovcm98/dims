<script lang="ts">
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Button from '#lib/ui/components/Button.svelte';
  import OnlineRequired from '#lib/ui/components/OnlineRequired.svelte';
  import StatusPill from '#lib/ui/components/StatusPill.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';

  let { error }: { error: { message?: string; status?: number } } = $props();

  const notFoundBody =
    '요청하신 주소가 없거나 이동되었습니다. 주소를 다시 확인하거나 홈으로 돌아가세요.';
  const errorBody =
    '예상치 못한 오류가 발생했습니다. 로컬에 저장된 학습 기록은 안전하게 유지됩니다.';
  const errorHelp = '문제가 반복되면 설정 > 기기 · 동기화에서 상태를 확인하세요.';

  const offline = $derived(!app.online);
  const code = $derived(error?.status ?? 500);
  const homeHref = resolve('/(local)');

  function reloadCurrent(): void {
    window.location.reload();
  }
</script>

<svelte:head>
  <title>오류 · Dims</title>
</svelte:head>

{#if offline}
  <OnlineRequired />
{:else}
  <div class="wrap">
    <div class="card">
      {#if code === 404}
        <StatusPill class="chip" label="404 · Not Found" tone="neutral" />
        <h1>페이지를 찾을 수 없습니다</h1>
        <p class="body muted">{notFoundBody}</p>
        <div class="actions">
          <Button variant="primary" onclick={() => (window.location.href = homeHref)}>
            홈으로
          </Button>
          <Button variant="secondary" onclick={() => history.back()}>이전 페이지</Button>
        </div>
        <hr class="divider" />
        <p class="path">경로: {page.url.pathname}</p>
      {:else}
        <StatusPill class="chip" label="500 · Unexpected Error" tone="danger" />
        <h1>문제가 생겼습니다</h1>
        <p class="body muted">{errorBody}</p>
        <div class="actions">
          <Button variant="primary" onclick={reloadCurrent}>다시 시도</Button>
          <Button variant="secondary" onclick={() => (window.location.href = homeHref)}>
            홈으로
          </Button>
        </div>
        <hr class="divider" />
        <p class="help">{errorHelp}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .wrap {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
  }

  .card {
    width: min(480px, 100%);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
  }

  .body {
    font-size: var(--dims-text-sm);
    line-height: 1.5;
  }

  .divider {
    width: 100%;
    margin: var(--dims-space-1) 0 0;
    border: 0;
    border-top: 1px solid var(--dims-line);
  }

  .path,
  .help {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  @media (max-width: 767px) {
    .card {
      padding: var(--dims-space-3);
    }
  }

  :global(html[data-device='phone']) .card {
    padding: var(--dims-space-3);
  }
</style>
