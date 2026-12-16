<script lang="ts">
  import Select from '../Select.svelte';

  let {
    disabled = false,
    onchange,
    oninput
  }: {
    disabled?: boolean;
    onchange?: (event: Event) => void;
    oninput?: (event: Event) => void;
  } = $props();

  let value = $state('a');
</script>

<Select
  id="harness-select"
  bind:value
  size="compact"
  {disabled}
  {onchange}
  {oninput}
  aria-label="하네스 선택"
>
  <optgroup label="그룹 A">
    <option value="a">알파</option>
    <option value="b">베타</option>
  </optgroup>
  <optgroup label="그룹 B">
    <option value="c">감마</option>
  </optgroup>
</Select>
<p data-testid="bound-value">{value}</p>
