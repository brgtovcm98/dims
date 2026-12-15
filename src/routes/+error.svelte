<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/ui/components/Button.svelte';
  import OnlineRequired from '#lib/ui/components/OnlineRequired.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';

  let { error }: { error: { message?: string; status?: number } } = $props();

  const notFoundBody =
    '요청하신 주소가 없거나 이동되었습니다. 주소를 다시 확인하거나 홈으로 돌아가세요.';
  const errorBody =
    '예상치 못한 오류가 발생했습니다. 로컬에 저장된 학습 기록은 안전하게 유지됩니다.';

  const offline = $derived(!app.online);
  const code = $derived(error?.status ?? 500);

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
        <span class="chip">404 · Not Found</span>
        <h1>페이지를 찾을 수 없습니다</h1>
        <p class="muted">{notFoundBody}</p>
        <div class="actions">
          <Button variant="primary" onclick={() => (window.location.href = '/')}>홈으로</Button>
          <Button variant="secondary" onclick={() => history.back()}>이전 페이지</Button>
        </div>
        <p class="path">경로: {page.url.pathname}</p>
      {:else}
        <span class="chip">500 · Unexpected Error</span>
        <h1>문제가 생겼습니다</h1>
        <p class="muted">{errorBody}</p>
        <div class="actions">
          <Button variant="primary" onclick={reloadCurrent}>다시 시도</Button>
          <Button variant="secondary" onclick={() => (window.location.href = '/')}>홈으로</Button>
        </div>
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
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .path {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    gap: var(--dims-space-1);
  }
</style>
