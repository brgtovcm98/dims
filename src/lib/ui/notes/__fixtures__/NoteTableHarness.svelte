<script lang="ts">
  import NoteTable from '../NoteTable.svelte';
  import type { NoteListItem } from '../model.js';

  let { rows, now }: { rows: NoteListItem[]; now: number } = $props();
  let scrollResetKey = $state('a');
</script>

<button
  type="button"
  data-testid="reset-scroll-focus"
  onclick={(event) => {
    event.stopPropagation();
    scrollResetKey = scrollResetKey === 'a' ? 'b' : 'a';
  }}
>
  스크롤 초기화
</button>
<NoteTable {rows} timezone="UTC" {now} {scrollResetKey} />
