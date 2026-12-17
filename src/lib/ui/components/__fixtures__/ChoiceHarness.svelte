<script lang="ts">
  import Checkbox from '../Checkbox.svelte';
  import Radio from '../Radio.svelte';

  let {
    oncheck
  }: {
    oncheck?: (event: Event) => void;
  } = $props();

  let checked = $state(false);
  let group = $state('b');
</script>

<Checkbox aria-label="바인딩 체크" bind:checked onchange={oncheck} />
<p data-testid="checkbox-value">{String(checked)}</p>
<Radio name="bound-group" value="a" bind:group aria-label="그룹 A" />
<Radio name="bound-group" value="b" bind:group aria-label="그룹 B" />
<p data-testid="radio-value">{String(group)}</p>
