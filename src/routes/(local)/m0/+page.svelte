<script lang="ts">
  import { resolve } from '$app/paths';
  import { onMount } from 'svelte';

  let status = $state('checking');
  let digest = $state('');

  onMount(async () => {
    try {
      if (!globalThis.crypto?.subtle) {
        throw new Error('crypto.subtle unavailable');
      }
      const bytes = new TextEncoder().encode('dims-m0');
      const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      digest = Array.from(new Uint8Array(hash))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      status = 'ok';
    } catch (error) {
      status = error instanceof Error ? error.message : 'error';
    }
  });
</script>

<svelte:head>
  <title>Dims M0 local probe</title>
</svelte:head>

<main>
  <h1 data-testid="m0-title">Dims M0 local probe</h1>
  <p>
    crypto.subtle: <strong data-testid="crypto-status">{status}</strong>
  </p>
  {#if digest}
    <p data-testid="crypto-digest">{digest}</p>
  {/if}
  <nav>
    <a data-testid="m0-next-link" href={resolve('/(local)/m0/next')}>Second local route</a>
  </nav>
</main>
