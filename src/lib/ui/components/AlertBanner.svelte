<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    tone = 'neutral',
    title,
    children,
    action
  }: {
    tone?: 'neutral' | 'warning' | 'success' | 'alert' | 'action';
    title?: string;
    children?: Snippet;
    action?: Snippet;
  } = $props();
</script>

<div class="banner {tone}" role={tone === 'alert' ? 'alert' : 'status'}>
  <div class="body">
    {#if title}
      <strong>{title}</strong>
    {/if}
    {#if children}
      <div class="text">{@render children()}</div>
    {/if}
  </div>
  {#if action}
    <div class="action">{@render action()}</div>
  {/if}
</div>

<style>
  .banner {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    padding: 10px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    font-size: var(--dims-text-sm);
    background: var(--dims-soft);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .text {
    color: var(--dims-ink-muted);
  }

  .warning {
    background: var(--dims-surface-warning);
    border-color: color-mix(in srgb, var(--dims-learning) 30%, var(--dims-border));
  }

  .success {
    background: var(--dims-surface-success);
    border-color: color-mix(in srgb, var(--dims-review) 30%, var(--dims-border));
  }

  .alert {
    background: var(--dims-surface-alert);
    border-color: color-mix(in srgb, var(--dims-danger) 35%, var(--dims-border));
  }

  .action {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
  }
</style>
