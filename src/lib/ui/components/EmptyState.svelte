<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, description, action }: { title: string; description?: string; action?: Snippet } =
    $props();
</script>

<div class="empty">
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

  p {
    max-width: 42ch;
    font-size: var(--dims-text-sm);
  }

  .action {
    display: flex;
    gap: var(--dims-space-1);
    margin-top: var(--dims-space-1);
  }
</style>
