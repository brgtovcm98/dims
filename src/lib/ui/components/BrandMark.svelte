<script lang="ts">
  import Icon from './Icon.svelte';

  let { size = 28 }: { size?: number } = $props();
</script>

<span class="mark" style={`--mark-size: ${size}px`} aria-hidden="true">
  <Icon name="check" size={Math.round(size * 0.58)} />
</span>

<style>
  .mark {
    display: inline-grid;
    place-items: center;
    width: var(--mark-size);
    height: var(--mark-size);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    flex: 0 0 auto;
  }
</style>
