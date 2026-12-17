<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  type IconName = ComponentProps<typeof Icon>['name'];

  let {
    icon,
    title,
    description,
    action
  }: {
    icon?: IconName;
    title: string;
    description?: string;
    action?: Snippet;
  } = $props();
</script>

<div class="empty">
  {#if icon}
    <span class="icon-badge" aria-hidden="true">
      <Icon name={icon} size={22} />
    </span>
  {/if}
  <h3>{title}</h3>
  {#if description}
    <p class="muted">{description}</p>
  {/if}
  {#if action}
    <div class="action">{@render action()}</div>
  {/if}
</div>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0;
    text-align: center;
    padding: 64px var(--dims-space-2);
  }

  .icon-badge {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    margin-bottom: var(--dims-space-2);
    border-radius: 50%;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
  }

  h3 {
    font-size: var(--dims-text-lg);
    line-height: var(--dims-leading-snug);
    font-weight: var(--dims-font-weight-bold);
    color: var(--dims-ink);
  }

  p {
    max-width: 560px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
  }

  h3 + p {
    margin-top: 6px;
  }

  .action {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: var(--dims-space-2);
  }
</style>
