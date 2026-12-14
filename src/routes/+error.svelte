<script lang="ts">
  import Button from '#lib/ui/components/Button.svelte';
  import Icon from '#lib/ui/components/Icon.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';

  let { error }: { error: { message?: string; status?: number } } = $props();

  const offline = $derived(!app.online);
  const message = $derived(
    offline
      ? '인터넷에 연결되어 있지 않고 이 화면은 아직 저장되지 않았습니다.'
      : (error?.message ?? '요청을 처리하지 못했습니다.')
  );
</script>

<svelte:head>
  <title>오류 · Dims</title>
</svelte:head>

<div class="wrap">
  <div class="card">
    <span class="icon"><Icon name={offline ? 'clock' : 'help'} size={24} /></span>
    <h1>{offline ? '오프라인' : '문제가 발생했습니다'}</h1>
    <p class="muted">{message}</p>
    {#if error?.status}
      <p class="status">HTTP {error.status}</p>
    {/if}
    <div class="actions">
      <Button variant="secondary" onclick={() => history.back()}>뒤로</Button>
      <Button variant="primary" onclick={() => (window.location.href = '/')}>홈으로</Button>
    </div>
  </div>
</div>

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

  .icon {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
  }

  .status {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .actions {
    display: flex;
    gap: var(--dims-space-1);
  }
</style>
