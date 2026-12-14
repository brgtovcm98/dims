<script lang="ts">
  import { resolve } from '$app/paths';
</script>

<svelte:head>
  <title>Dims M0 second local route</title>
</svelte:head>

<main>
  <h1 data-testid="m0-next-title">Second local route</h1>
  <p data-testid="m0-next-body">Client-side navigation inside the (local) route group works.</p>
  <a data-testid="m0-back-link" href={resolve('/(local)/m0')}>Back to probe</a>
</main>
