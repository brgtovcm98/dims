<script lang="ts">
  import { page } from '$app/state';
  import StudyScreen from '#lib/ui/components/StudyScreen.svelte';

  const name = $derived(page.url.searchParams.get('name') ?? '');
</script>

{#if name}
  <StudyScreen target={{ type: 'group', name }} />
{/if}
