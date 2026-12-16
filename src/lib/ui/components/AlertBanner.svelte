<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  type IconName = ComponentProps<typeof Icon>['name'];

  let {
    tone = 'neutral',
    title,
    inline = false,
    icon,
    children,
    action
  }: {
    tone?: 'neutral' | 'warning' | 'success' | 'alert' | 'action';
    title?: string;
    inline?: boolean;
    icon?: IconName;
    children?: Snippet;
    action?: Snippet;
  } = $props();
</script>

{#if inline}
  <div class="banner inline {tone}" role={tone === 'alert' ? 'alert' : 'status'}>
    {#if icon}
      <span class="inline-icon" aria-hidden="true"><Icon name={icon} size={16} /></span>
    {/if}
    <p class="inline-body">
      {#if title}<strong>{title}</strong>{/if}
      {#if children}<span class="inline-text">{@render children()}</span>{/if}
    </p>
    {#if action}
      <div class="action">{@render action()}</div>
    {/if}
  </div>
{:else}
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
{/if}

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

  .inline {
    min-height: 38px;
    padding: var(--dims-space-1) 12px;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
  }

  .inline-icon {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
  }

  .inline-body {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    flex: 1 1 200px;
    min-width: 0;
    font-size: var(--dims-text-sm);
    line-height: 1.45;
  }

  .inline-body strong {
    font-weight: 600;
  }

  .inline .inline-text {
    color: inherit;
  }

  .inline.warning {
    color: var(--dims-learning);
  }

  .inline.neutral {
    background: var(--dims-soft);
    border-color: var(--dims-line);
    color: var(--dims-ink);
  }

  .inline.success {
    color: var(--dims-review);
  }

  .inline.alert {
    color: var(--dims-danger);
  }

  .inline .action {
    flex: 0 1 auto;
    flex-wrap: wrap;
  }
</style>
