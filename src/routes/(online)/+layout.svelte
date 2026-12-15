<script lang="ts">
  import type { Snippet } from 'svelte';
  import { resolve } from '$app/paths';
  import { app } from '#lib/ui/state/app.svelte.js';
  import Icon from '#lib/ui/components/Icon.svelte';

  let { children }: { children: Snippet } = $props();
</script>

<div class="online-content" hidden={!app.online}>
  {@render children()}
</div>

{#if !app.online}
  <div class="online-required dims-page" role="status" aria-live="polite">
    <div class="box">
      <span class="icon"><Icon name="clock" size={24} /></span>
      <h1>인터넷에 연결되면 사용할 수 있습니다</h1>
      <p class="muted">이 화면은 온라인 전용입니다. 연결 후 다시 시도해 주세요.</p>
      <a class="home-link" href={resolve('/(local)')}>홈으로</a>
    </div>
  </div>
{/if}

<style>
  .online-content[hidden] {
    display: none;
  }

  .online-required {
    display: grid;
    place-items: center;
    min-height: 60dvh;
  }

  .box {
    width: min(440px, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4) var(--dims-space-2);
    text-align: center;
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

  .home-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }
</style>
