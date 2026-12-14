<script lang="ts">
  import { page } from '$app/state';
  import NoteTypeEditor from '#lib/ui/notetypes/NoteTypeEditor.svelte';

  let typeId = $derived(page.params.id ?? null);
</script>

{#if typeId === 'new'}
  <NoteTypeEditor />
{:else}
  {#key typeId}
    <NoteTypeEditor {typeId} />
  {/key}
{/if}
