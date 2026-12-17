<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLInputAttributes, 'type' | 'class' | 'checked' | 'children'> {
    checked?: boolean;
    class?: string;
  }

  let { checked = $bindable(false), class: className = '', ...rest }: Props = $props();
</script>

<span class="switch {className}">
  <input
    type="checkbox"
    role="switch"
    aria-checked={checked ? 'true' : 'false'}
    bind:checked
    {...rest}
  />
  <span class="switch-knob" aria-hidden="true"></span>
</span>

<style>
  .switch {
    position: relative;
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--dims-switch-w);
    height: var(--dims-switch-h);
    vertical-align: middle;
  }

  input {
    grid-area: 1 / 1;
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: var(--dims-switch-track);
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  input:hover:not(:disabled) {
    background: var(--dims-switch-track-hover);
  }

  input:checked {
    background: var(--dims-switch-track-on);
  }

  input:checked:hover:not(:disabled) {
    background: var(--dims-switch-track-on-hover);
  }

  input:disabled {
    background: var(--dims-switch-disabled-bg);
    cursor: not-allowed;
  }

  .switch-knob {
    grid-area: 1 / 1;
    justify-self: start;
    width: var(--dims-switch-knob-size);
    height: var(--dims-switch-knob-size);
    margin-left: 3px;
    border-radius: 50%;
    background: var(--dims-switch-knob);
    pointer-events: none;
    transition:
      transform 120ms ease,
      background-color 120ms ease;
  }

  input:checked + .switch-knob {
    background: var(--dims-switch-knob-on);
    transform: translateX(calc(var(--dims-switch-w) - var(--dims-switch-knob-size) - 6px));
  }

  input:disabled + .switch-knob {
    background: var(--dims-switch-disabled-knob);
  }
</style>
