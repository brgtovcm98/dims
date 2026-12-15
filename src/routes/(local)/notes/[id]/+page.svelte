<script lang="ts">
  import { page } from '$app/state';
  import NoteEditor from '#lib/ui/notes/NoteEditor.svelte';

  let noteId = $derived(page.params.id ?? '');
</script>

<svelte:head>
  <title>노트 편집 · Dims</title>
</svelte:head>

{#if noteId}
  {#key noteId}
    <NoteEditor {noteId} />
  {/key}
{:else}
  <p class="missing">노트를 찾을 수 없습니다.</p>
{/if}

<style>
  .missing {
    padding: var(--dims-space-4);
    text-align: center;
  }
</style>
