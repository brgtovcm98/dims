<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  type RadioSize = 16 | 18;
  type RadioVariant = 'control' | 'overlay';

  interface Props extends Omit<
    HTMLInputAttributes,
    'type' | 'size' | 'class' | 'checked' | 'value' | 'children'
  > {
    checked?: boolean;
    group?: unknown;
    value?: string | number;
    size?: RadioSize;
    variant?: RadioVariant;
    class?: string;
  }

  let {
    checked = $bindable(false),
    group = $bindable(),
    value,
    size = 18,
    variant = 'control',
    class: className = '',
    onchange,
    ...rest
  }: Props = $props();

  const isChecked = $derived(group !== undefined ? group === value : checked);

  function handleChange(event: Event & { currentTarget: HTMLInputElement }): void {
    if (group !== undefined) group = value;
    else checked = true;
    onchange?.(event);
  }
</script>

{#if variant === 'overlay'}
  <input
    type="radio"
    class="radio-input overlay {className}"
    checked={isChecked}
    {value}
    onchange={handleChange}
    {...rest}
  />
{:else}
  <span class="radio size-{size} {className}">
    <input
      type="radio"
      class="radio-input"
      checked={isChecked}
      {value}
      onchange={handleChange}
      {...rest}
    />
    <span class="radio-dot" aria-hidden="true"></span>
  </span>
{/if}

<style>
  .radio {
    position: relative;
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--radio-size);
    height: var(--radio-size);
    vertical-align: middle;
  }

  .size-16 {
    --radio-size: var(--dims-check-size-sm);
    --radio-dot-size: 6px;
  }

  .size-18 {
    --radio-size: var(--dims-check-size-md);
    --radio-dot-size: 7px;
  }

  .radio-input:not(.overlay) {
    grid-area: 1 / 1;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    border: 1px solid var(--dims-check-border);
    border-radius: 50%;
    background: var(--dims-check-bg);
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }

  .radio-input:not(.overlay):hover:not(:disabled) {
    border-color: var(--dims-check-border-hover);
    background: var(--dims-check-bg-hover);
  }

  .radio-input:not(.overlay):checked {
    border-color: var(--dims-check-checked-border);
    background: var(--dims-check-checked-bg);
  }

  .radio-input:not(.overlay):checked:hover:not(:disabled) {
    border-color: var(--dims-check-checked-border-hover);
    background: var(--dims-check-checked-bg-hover);
  }

  .radio-input:not(.overlay):disabled {
    border-color: var(--dims-check-disabled-border);
    background: var(--dims-check-disabled-bg);
    cursor: not-allowed;
  }

  .radio-dot {
    grid-area: 1 / 1;
    width: var(--radio-dot-size);
    height: var(--radio-dot-size);
    border-radius: 50%;
    background: var(--dims-check-mark);
    opacity: 0;
    pointer-events: none;
  }

  .radio-input:checked + .radio-dot {
    opacity: 1;
  }

  .radio-input:disabled + .radio-dot {
    background: var(--dims-check-disabled-mark);
  }

  .overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
</style>
