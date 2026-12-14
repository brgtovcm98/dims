<script lang="ts">
  import { page } from '$app/state';
  import StudyScreen from '#lib/ui/components/StudyScreen.svelte';

  const deckId = $derived(page.params.deckId ?? '');
</script>

{#if deckId}
  <StudyScreen target={{ type: 'deck', deckId }} />
{/if}
