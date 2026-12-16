<script lang="ts">
  import { untrack } from 'svelte';
  import type { NoteTypeDefinition } from '#lib/shared/types.js';
  import BlockTemplateEditor from '../BlockTemplateEditor.svelte';

  let {
    initial,
    readonly = false,
    sampleValues,
    onLatest,
    onSelect
  }: {
    initial: NoteTypeDefinition;
    readonly?: boolean;
    sampleValues?: Record<string, string>;
    onLatest?: (definition: NoteTypeDefinition) => void;
    onSelect?: (templateId: string) => void;
  } = $props();

  let definition = $state(untrack(() => structuredClone(initial)));
  let templateId = $state<string | undefined>(undefined);

  function handleChange(next: NoteTypeDefinition): void {
    definition = next;
    onLatest?.(next);
  }

  function handleSelect(id: string): void {
    templateId = id;
    onSelect?.(id);
  }
</script>

<BlockTemplateEditor
  {definition}
  {templateId}
  {readonly}
  {sampleValues}
  onChange={handleChange}
  onSelectTemplate={handleSelect}
/>
