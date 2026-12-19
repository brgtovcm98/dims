<script lang="ts">
  import { untrack } from 'svelte';
  import type { NoteTypeDefinition } from '#lib/shared/types.js';
  import BlockTemplateEditor from '../BlockTemplateEditor.svelte';

  let {
    initial,
    readonly = false,
    sampleValues,
    onLatest,
    onSelect,
    externalSwap
  }: {
    initial: NoteTypeDefinition;
    readonly?: boolean;
    sampleValues?: Record<string, string>;
    onLatest?: (definition: NoteTypeDefinition) => void;
    onSelect?: (templateId: string) => void;
    externalSwap?: { show: NoteTypeDefinition; hide: NoteTypeDefinition };
  } = $props();

  let definition = $state(untrack(() => structuredClone(initial)));
  let templateId = $state<string | undefined>(undefined);
  let swapped = $state(false);

  function handleChange(next: NoteTypeDefinition): void {
    definition = next;
    onLatest?.(next);
  }

  function handleSelect(id: string): void {
    templateId = id;
    onSelect?.(id);
  }

  function handleExternalSwap(event: MouseEvent): void {
    event.stopPropagation();
    if (!externalSwap) return;
    swapped = !swapped;
    definition = structuredClone(swapped ? externalSwap.hide : externalSwap.show);
  }
</script>

{#if externalSwap}
  <button type="button" data-testid="external-swap" onclick={handleExternalSwap}>외부 전환</button>
{/if}

<BlockTemplateEditor
  {definition}
  {templateId}
  {readonly}
  {sampleValues}
  onChange={handleChange}
  onSelectTemplate={handleSelect}
/>
