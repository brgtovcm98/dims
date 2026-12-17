<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  type CheckboxSize = 16 | 18;

  interface Props extends Omit<
    HTMLInputAttributes,
    'type' | 'size' | 'class' | 'checked' | 'indeterminate' | 'children'
  > {
    checked?: boolean;
    indeterminate?: boolean;
    size?: CheckboxSize;
    class?: string;
  }

  let {
    checked = $bindable(false),
    indeterminate = $bindable(false),
    size = 18,
    class: className = '',
    ...rest
  }: Props = $props();

  let inputEl = $state<HTMLInputElement>();

  $effect(() => {
    if (inputEl) inputEl.indeterminate = indeterminate;
  });
</script>

<span class="checkbox size-{size} {className}">
  <input bind:this={inputEl} type="checkbox" bind:checked {...rest} />
  <span class="checkbox-mark" aria-hidden="true">
    {#if indeterminate}
      <Icon name="bury" size={size === 16 ? 12 : 14} />
    {:else}
      <Icon name="check" size={size === 16 ? 12 : 14} />
    {/if}
  </span>
</span>

<style>
  .checkbox {
    position: relative;
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--checkbox-size);
    height: var(--checkbox-size);
    vertical-align: middle;
  }

  .size-16 {
    --checkbox-size: var(--dims-check-size-sm);
  }

  .size-18 {
    --checkbox-size: var(--dims-check-size-md);
  }

  input {
    grid-area: 1 / 1;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    border: 1px solid var(--dims-check-border);
    border-radius: var(--dims-check-radius);
    background: var(--dims-check-bg);
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }

  input:hover:not(:disabled) {
    border-color: var(--dims-check-border-hover);
    background: var(--dims-check-bg-hover);
  }

  input:checked,
  input:indeterminate {
    border-color: var(--dims-check-checked-border);
    background: var(--dims-check-checked-bg);
  }

  input:checked:hover:not(:disabled),
  input:indeterminate:hover:not(:disabled) {
    border-color: var(--dims-check-checked-border-hover);
    background: var(--dims-check-checked-bg-hover);
  }

  input:disabled {
    border-color: var(--dims-check-disabled-border);
    background: var(--dims-check-disabled-bg);
    cursor: not-allowed;
  }

  input:disabled:checked,
  input:disabled:indeterminate {
    border-color: var(--dims-check-disabled-border);
    background: var(--dims-check-disabled-bg);
  }

  .checkbox-mark {
    grid-area: 1 / 1;
    display: inline-grid;
    place-items: center;
    color: var(--dims-check-mark);
    opacity: 0;
    pointer-events: none;
  }

  input:checked + .checkbox-mark,
  input:indeterminate + .checkbox-mark {
    opacity: 1;
  }

  input:disabled + .checkbox-mark {
    color: var(--dims-check-disabled-mark);
  }

  .checkbox-mark :global(svg) {
    display: block;
    stroke-width: 2.4;
  }
</style>
