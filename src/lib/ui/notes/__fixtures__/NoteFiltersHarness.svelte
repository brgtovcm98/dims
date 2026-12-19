<script lang="ts">
  import { untrack } from 'svelte';
  import type { NoteTypeRow } from '../../../client/db/tables.js';
  import NoteFilters from '../NoteFilters.svelte';
  import {
    filterNoteItems,
    type DeckFilterOption,
    type NoteFilters as NoteFiltersState,
    type NoteListItem
  } from '../model.js';

  let {
    initialFilters,
    items,
    deckOptions,
    types,
    allTags
  }: {
    initialFilters: NoteFiltersState;
    items: NoteListItem[];
    deckOptions: DeckFilterOption[];
    types: NoteTypeRow[];
    allTags: string[];
  } = $props();

  let filters = $state<NoteFiltersState>({ ...untrack(() => initialFilters) });
</script>

<NoteFilters bind:filters {deckOptions} {types} {allTags} />
<p data-testid="filter-values">{filters.deck}|{filters.notetype}|{filters.tag}</p>
<p data-testid="visible-ids">
  {filterNoteItems(items, filters)
    .map((item) => item.id)
    .join(',')}
</p>
