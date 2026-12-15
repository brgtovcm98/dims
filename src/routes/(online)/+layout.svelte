<script lang="ts">
  import type { Snippet } from 'svelte';
  import { app } from '#lib/ui/state/app.svelte.js';
  import OnlineRequired from '#lib/ui/components/OnlineRequired.svelte';

  let { children }: { children: Snippet } = $props();
</script>

<div class="online-content" hidden={!app.online}>
  {@render children()}
</div>

{#if !app.online}
  <OnlineRequired />
{/if}

<style>
  .online-content[hidden] {
    display: none;
  }
</style>
