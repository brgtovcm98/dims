<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';

  type FieldSize = 'default' | 'filter' | 'compact';

  let {
    label,
    labelSuffix,
    requiredMark = false,
    type = 'text',
    multiline = false,
    rows = 3,
    value = $bindable(''),
    placeholder,
    autocomplete,
    inputmode,
    error,
    hint,
    disabled = false,
    locked = false,
    size = 'default',
    name,
    list,
    maxlength,
    onenter,
    action
  }: {
    label: string;
    labelSuffix?: string;
    requiredMark?: boolean;
    type?: 'text' | 'password' | 'number' | 'search' | 'email';
    multiline?: boolean;
    rows?: number;
    value?: string;
    placeholder?: string;
    autocomplete?: HTMLInputAttributes['autocomplete'];
    inputmode?: 'text' | 'numeric' | 'decimal';
    error?: string;
    hint?: string;
    disabled?: boolean;
    locked?: boolean;
    size?: FieldSize;
    name?: string;
    list?: string;
    maxlength?: number;
    onenter?: () => void;
    action?: Snippet;
  } = $props();

  const id = `field-${Math.random().toString(36).slice(2, 9)}`;
</script>

<div class="field {size}" class:invalid={Boolean(error)}>
  <label for={id}>
    {label}{#if requiredMark}<span class="required-mark"> *</span>{/if}{#if labelSuffix}<span
        class="label-suffix"
      >
        {` ${labelSuffix}`}
      </span>{/if}
  </label>
  <div class="control" class:multiline>
    {#if multiline}
      <textarea
        {id}
        {name}
        {placeholder}
        {maxlength}
        {disabled}
        {rows}
        readonly={locked}
        bind:value
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}></textarea>
    {:else}
      <input
        {id}
        {type}
        {name}
        {list}
        {placeholder}
        {autocomplete}
        {inputmode}
        {maxlength}
        {disabled}
        readonly={locked}
        bind:value
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        onkeydown={(event) => {
          if (event.key === 'Enter' && onenter) {
            event.preventDefault();
            onenter();
          }
        }}
      />
    {/if}
    {#if action}
      <div class="action">{@render action()}</div>
    {/if}
  </div>
  {#if error}
    <p class="note error" id={`${id}-note`}>{error}</p>
  {:else if hint}
    <p class="note" id={`${id}-note`}>{hint}</p>
  {/if}
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  label {
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .required-mark {
    color: var(--dims-danger);
  }

  .label-suffix {
    margin-left: 4px;
    font-weight: 400;
    color: var(--dims-ink-muted);
  }

  .control {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    padding: 0 12px;
  }

  .control.multiline {
    align-items: stretch;
    padding: 0 12px;
  }

  input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: transparent;
    height: var(--dims-field-h);
    font-size: var(--dims-text-md);
  }

  textarea {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: transparent;
    padding: 12px 0;
    min-height: 68px;
    resize: vertical;
    line-height: 1.45;
    font-size: var(--dims-text-md);
  }

  .filter input {
    height: var(--dims-field-filter-h);
    font-size: var(--dims-text-sm);
  }

  .compact input {
    height: var(--dims-field-compact-h);
    font-size: var(--dims-text-sm);
  }

  input[readonly] {
    color: var(--dims-ink-muted);
  }

  .control:focus-within {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .invalid .control {
    border-color: var(--dims-danger);
  }

  .note {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .error {
    color: var(--dims-danger);
  }

  .action {
    display: flex;
    align-items: center;
  }
</style>
