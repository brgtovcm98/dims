<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLSelectAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  type SelectSize = 'compact' | 'standard' | 'filter';

  interface Props extends Omit<
    HTMLSelectAttributes,
    'value' | 'size' | 'disabled' | 'class' | 'children'
  > {
    size?: SelectSize;
    disabled?: boolean;
    value?: string | number;
    class?: string;
    children?: Snippet;
  }

  let {
    size = 'compact',
    disabled = false,
    value = $bindable<string | number>(),
    class: className = '',
    children,
    ...rest
  }: Props = $props();
</script>

<span class="select-field {size} {className}" class:disabled>
  <select {disabled} bind:value {...rest}>
    {@render children?.()}
  </select>
  <span class="select-chevron" aria-hidden="true">
    <Icon name="chevron" size={16} />
  </span>
</span>

<style>
  .select-field {
    position: relative;
    display: inline-grid;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    padding-right: var(--dims-select-chevron-size);
  }

  select {
    width: calc(100% + var(--dims-select-chevron-size));
    min-width: 0;
    max-width: calc(100% + var(--dims-select-chevron-size));
    margin: 0;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-select-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-family: inherit;
    font-weight: var(--dims-select-font-weight);
    line-height: var(--dims-select-line-height);
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
  }

  .compact select {
    height: var(--dims-select-compact-h);
    padding: 0 var(--dims-select-compact-pad-x);
    font-size: var(--dims-select-compact-font-size);
  }

  .filter select {
    height: var(--dims-field-filter-h);
    padding: 0 var(--dims-select-standard-pad-x);
    font-size: var(--dims-select-standard-font-size);
  }

  .standard select {
    height: var(--dims-select-standard-h);
    padding: 0 var(--dims-select-standard-pad-x);
    font-size: var(--dims-select-standard-font-size);
  }

  .filter select {
    height: var(--dims-field-filter-h);
    padding: 0 var(--dims-select-standard-pad-x);
    font-size: var(--dims-select-standard-font-size);
  }

  select:disabled {
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    opacity: 1;
    cursor: default;
  }

  .select-chevron {
    position: absolute;
    top: 50%;
    display: grid;
    place-items: center;
    width: var(--dims-select-chevron-size);
    height: var(--dims-select-chevron-size);
    color: var(--dims-ink-muted);
    transform: translateY(-50%);
    pointer-events: none;
  }

  /* The wrapper reserves the chevron width so select padding stays 10/12px. */
  .compact .select-chevron {
    right: var(--dims-select-compact-pad-x);
  }

  .filter .select-chevron {
    right: var(--dims-select-standard-pad-x);
  }

  .standard .select-chevron {
    right: var(--dims-select-standard-pad-x);
  }

  .filter .select-chevron {
    right: var(--dims-select-standard-pad-x);
  }

  @media (max-width: 767px) {
    .filter select {
      height: var(--dims-field-h);
    }
  }

  .select-chevron :global(svg) {
    display: block;
    width: var(--dims-select-chevron-size);
    height: var(--dims-select-chevron-size);
  }

  :global(html[data-device='phone']) .filter select {
    height: var(--dims-field-h);
  }
</style>
