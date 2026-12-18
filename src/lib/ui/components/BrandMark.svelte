<script lang="ts">
  import Icon from './Icon.svelte';

  let { size = 28 }: { size?: number } = $props();
</script>

<span class="mark" style={`--mark-size: ${size}px`} aria-hidden="true">
  <span class="back"></span>
  <span class="front">
    <Icon name="check" size={Math.round(size * 0.44)} />
  </span>
</span>

<style>
  .mark {
    position: relative;
    display: inline-block;
    width: var(--mark-size);
    height: var(--mark-size);
    flex: 0 0 auto;
  }

  .back,
  .front {
    position: absolute;
    display: block;
    background: var(--dims-ink);
    border-radius: 22%;
  }

  .back {
    top: 0;
    left: 2%;
    width: 72%;
    height: 72%;
    transform: rotate(-10deg);
    transform-origin: 50% 50%;
  }

  .front {
    right: 0;
    bottom: 0;
    width: 74%;
    height: 74%;
    display: grid;
    place-items: center;
    color: var(--dims-on-primary);
    border-radius: 20%;
    box-shadow: 0 0 0 calc(var(--mark-size) * 0.045) var(--dims-paper);
  }
</style>
