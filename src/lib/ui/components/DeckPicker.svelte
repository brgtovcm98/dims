<script lang="ts">
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import Select from './Select.svelte';
  import {
    deckPickerOptionLabel,
    groupDeckPickerOptions,
    type DeckPickerOption
  } from './deck-picker.js';

  type SelectSize = 'compact' | 'standard';

  interface Props extends Pick<
    HTMLSelectAttributes,
    'id' | 'name' | 'title' | 'aria-label' | 'aria-describedby' | 'onchange' | 'oninput'
  > {
    options: readonly DeckPickerOption[];
    value?: string;
    placeholder?: string;
    size?: SelectSize;
    disabled?: boolean;
    class?: string;
  }

  let { options, value = $bindable(''), placeholder, size = 'standard', ...rest }: Props = $props();

  const grouped = $derived(groupDeckPickerOptions(options));
</script>

<Select {size} bind:value {...rest}>
  {#if placeholder}
    <option value="">{placeholder}</option>
  {/if}
  {#each grouped.ungrouped as option (option.id)}
    <option value={option.id} disabled={option.disabled}>{deckPickerOptionLabel(option)}</option>
  {/each}
  {#each grouped.groups as group (group.name)}
    <optgroup label={group.name}>
      {#each group.options as option (option.id)}
        <option value={option.id} disabled={option.disabled}>
          {deckPickerOptionLabel(option)}
        </option>
      {/each}
    </optgroup>
  {/each}
</Select>
