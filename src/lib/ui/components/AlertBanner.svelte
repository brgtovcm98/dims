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
      <div class="banner-action">{@render action()}</div>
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
      <div class="banner-action">{@render action()}</div>
    {/if}
  </div>
{/if}

<style>
  .banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    width: 100%;
    min-height: var(--dims-banner-min-h);
    padding: var(--dims-banner-pad-y) var(--dims-banner-pad-x);
    border: 1px solid var(--dims-banner-neutral-border);
    border-radius: var(--dims-banner-radius);
    background: var(--dims-banner-neutral-bg);
    color: var(--dims-banner-neutral-color);
    font-size: var(--dims-banner-font-size);
    font-weight: var(--dims-banner-font-weight);
    line-height: var(--dims-banner-line-height);
  }

  .banner :global(strong) {
    font-weight: var(--dims-font-weight-semibold);
  }

  .banner.neutral,
  .banner.success {
    background: var(--dims-banner-neutral-bg);
    border-color: var(--dims-banner-neutral-border);
    color: var(--dims-banner-neutral-color);
  }

  .banner.warning,
  .banner.alert {
    background: var(--dims-banner-warning-bg);
    border-color: var(--dims-banner-warning-border);
    color: var(--dims-banner-warning-color);
  }

  .banner.action {
    background: var(--dims-banner-action-bg);
    border: 0;
    color: var(--dims-banner-action-color);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  .text {
    color: inherit;
  }

  .banner-action {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    flex: 0 1 auto;
    flex-wrap: wrap;
  }

  .banner-action :global(a),
  .banner-action :global(button),
  .banner-action :global(.btn.btn) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: var(--dims-banner-action-font-size);
    font-weight: var(--dims-banner-action-font-weight);
    line-height: var(--dims-banner-action-line-height);
    letter-spacing: normal;
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
  }

  .banner-action :global(a:hover),
  .banner-action :global(button:hover:not(:disabled)),
  .banner-action :global(.btn.btn:hover:not(:disabled)) {
    background: transparent;
    text-decoration: underline;
  }

  .banner-action :global(button:disabled),
  .banner-action :global(.btn.btn:disabled) {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .inline {
    padding: var(--dims-banner-pad-y) var(--dims-banner-pad-x);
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
    font-size: var(--dims-banner-font-size);
    font-weight: var(--dims-banner-font-weight);
    line-height: var(--dims-banner-line-height);
  }

  .inline-body strong {
    font-weight: var(--dims-font-weight-semibold);
  }

  .inline .inline-text {
    color: inherit;
  }

  .inline .banner-action {
    flex: 0 1 auto;
  }

  @media (max-width: 767px) {
    .banner-action {
      row-gap: var(--dims-space-3);
    }

    .banner-action :global(a),
    .banner-action :global(button),
    .banner-action :global(.btn.btn) {
      position: relative;
    }

    .banner-action :global(a)::after,
    .banner-action :global(button)::after,
    .banner-action :global(.btn.btn)::after {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      width: max(100%, 44px);
      height: var(--dims-field-h);
      transform: translate(-50%, -50%);
    }
  }

  :global(html[data-device='phone']) .banner-action {
    row-gap: var(--dims-space-3);
  }

  :global(html[data-device='phone']) .banner-action :global(a),
  :global(html[data-device='phone']) .banner-action :global(button),
  :global(html[data-device='phone']) .banner-action :global(.btn.btn) {
    position: relative;
  }

  :global(html[data-device='phone']) .banner-action :global(a)::after,
  :global(html[data-device='phone']) .banner-action :global(button)::after,
  :global(html[data-device='phone']) .banner-action :global(.btn.btn)::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: max(100%, 44px);
    height: var(--dims-field-h);
    transform: translate(-50%, -50%);
  }
</style>
