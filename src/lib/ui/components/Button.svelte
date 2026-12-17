<script lang="ts">
  import type { Snippet } from 'svelte';

  type Variant = 'primary' | 'secondary' | 'danger' | 'reject' | 'soft-danger' | 'ghost';

  let {
    variant = 'secondary',
    type = 'button',
    disabled = false,
    loading = false,
    full = false,
    ariaLabel,
    onclick,
    children
  }: {
    variant?: Variant;
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    full?: boolean;
    ariaLabel?: string;
    onclick?: (event: MouseEvent) => void;
    children: Snippet;
  } = $props();
</script>

<button
  {type}
  class="btn {variant}"
  class:full
  disabled={disabled || loading}
  aria-label={ariaLabel}
  aria-busy={loading}
  {onclick}
>
  {#if loading}
    <span class="spinner" aria-hidden="true"></span>
  {/if}
  {@render children()}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border-radius: var(--dims-button-radius);
    border: 1px solid transparent;
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    white-space: nowrap;
    transition:
      background 120ms ease,
      border-color 120ms ease,
      opacity 120ms ease;
  }

  .full {
    width: 100%;
  }

  .primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .secondary {
    background: var(--dims-paper);
    border-color: var(--dims-border);
    color: var(--dims-ink);
  }

  .secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .danger {
    background: var(--dims-danger);
    color: var(--dims-on-danger);
  }

  .reject {
    background: var(--dims-paper);
    border-color: var(--dims-border);
    color: var(--dims-danger);
  }

  .soft-danger {
    background: var(--dims-surface-alert);
    border-color: var(--dims-border-danger);
    color: var(--dims-danger);
    padding: var(--dims-button-pad-y) var(--dims-button-pad-x);
  }

  .ghost {
    background: transparent;
    color: var(--dims-ink-muted);
    padding: 0 var(--dims-space-1);
  }

  .ghost:hover:not(:disabled) {
    color: var(--dims-ink);
    background: var(--dims-soft);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 767px) {
    .btn {
      min-height: 44px;
    }
  }

  :global(html[data-device='phone']) .btn {
    min-height: 44px;
  }
</style>
