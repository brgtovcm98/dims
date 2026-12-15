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
    gap: var(--dims-space-1);
    text-align: center;
    padding: var(--dims-space-5) var(--dims-space-2);
  }

  .icon-badge {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    margin-bottom: var(--dims-space-1);
    border-radius: 50%;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
  }

  p {
    max-width: 560px;
    font-size: var(--dims-text-sm);
  }

  .action {
    display: flex;
    gap: var(--dims-space-1);
    margin-top: var(--dims-space-1);
  }
</style>
