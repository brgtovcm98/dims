<script lang="ts">
  import Checkbox from '../Checkbox.svelte';
  import Radio from '../Radio.svelte';
  import Switch from '../Switch.svelte';

  let {
    oncheck
  }: {
    oncheck?: (event: Event) => void;
  } = $props();

  let checked = $state(false);
  let group = $state('b');
  let switched = $state(false);
</script>

<Checkbox aria-label="바인딩 체크" bind:checked onchange={oncheck} />
<p data-testid="checkbox-value">{String(checked)}</p>
<Radio name="bound-group" value="a" bind:group aria-label="그룹 A" />
<Radio name="bound-group" value="b" bind:group aria-label="그룹 B" />
<p data-testid="radio-value">{String(group)}</p>
<Switch aria-label="바인딩 스위치" bind:checked={switched} />
<p data-testid="switch-value">{String(switched)}</p>
