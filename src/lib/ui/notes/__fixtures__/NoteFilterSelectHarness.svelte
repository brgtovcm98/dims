<script lang="ts">
  import { untrack } from 'svelte';
  import NoteFilterSelect from '../NoteFilterSelect.svelte';

  let {
    label = '태그',
    initialValue = 'all',
    options,
    chip = false,
    onchange = () => undefined
  }: {
    label?: string;
    initialValue?: string;
    options: readonly { value: string; label: string }[];
    chip?: boolean;
    onchange?: (value: string) => void;
  } = $props();

  let value = $state(untrack(() => initialValue));
</script>

<NoteFilterSelect
  {label}
  {chip}
  {value}
  {options}
  onchange={(next) => {
    onchange(next);
    value = next;
  }}
/>
<p data-testid="bound-value">{value}</p>
