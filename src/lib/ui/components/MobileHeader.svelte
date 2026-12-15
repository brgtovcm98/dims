<script lang="ts">
  import BrandMark from './BrandMark.svelte';
  import StatusBar from './StatusBar.svelte';
</script>

<header class="mobile-header">
  <div class="brand">
    <BrandMark />
    <span class="brand-name">Dims</span>
  </div>
  <StatusBar variant="header" />
</header>

<style>
  .mobile-header {
    position: sticky;
    top: 0;
    z-index: 35;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-height: 56px;
    padding: var(--dims-space-1) var(--dims-space-2);
    padding-top: calc(var(--dims-space-1) + env(safe-area-inset-top));
    background: var(--dims-canvas);
    min-width: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .brand-name {
    font-size: var(--dims-text-lg);
    font-weight: 750;
    line-height: 1.2;
  }
</style>
