<script lang="ts">
  import { resolve } from '$app/paths';
  import type { NoteTypeRow } from '../../client/db/tables.js';
  import DeckPicker from '../components/DeckPicker.svelte';
  import Icon from '../components/Icon.svelte';
  import Select from '../components/Select.svelte';
  import { hrefSuffix } from '../paths.js';

  let {
    mode,
    noteId,
    types,
    selectedTypeId,
    deckId = $bindable(),
    deckPickerOptions,
    onTypeChange,
    onDeckDirty
  }: {
    mode: 'page' | 'panel' | 'study';
    noteId: string | null;
    types: NoteTypeRow[];
    selectedTypeId: string;
    deckId: string;
    deckPickerOptions: Array<{ id: string; label: string; group: string | null }>;
    onTypeChange: (event: Event) => void | Promise<void>;
    onDeckDirty: () => void;
  } = $props();

  const settingsTypesHref = resolve(`/(local)/settings${hrefSuffix({ query: { tab: 'types' } })}`);
</script>

<div class="form-grid" class:panel={mode === 'panel'} class:page={mode !== 'panel'}>
  <div class="field-select deck-field">
    <label for="note-deck">
      <span class="label-desktop">덱</span>
      <span class="label-mobile">대상 덱</span>
    </label>
    <DeckPicker
      size="standard"
      id="note-deck"
      options={deckPickerOptions}
      bind:value={deckId}
      onchange={onDeckDirty}
    />
  </div>

  <div class="field-select type-field">
    <div class="label-row">
      <label for="note-type">노트 유형</label>
      <a class="type-manage" href={settingsTypesHref}>노트 유형 관리</a>
    </div>
    <div class="type-select-wrap">
      <Select
        size="standard"
        id="note-type"
        value={selectedTypeId}
        onchange={onTypeChange}
        disabled={Boolean(noteId)}
      >
        {#each types.filter((type) => type.archived_at === null || type.id === selectedTypeId) as type (type.id)}
          <option value={type.id}>{type.name}</option>
        {/each}
      </Select>
      {#if noteId}
        <span class="lock-icon" aria-hidden="true"><Icon name="lock" /></span>
      {/if}
    </div>
  </div>
</div>

<style>
  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
    gap: 12px;
    min-width: 0;
  }

  .form-grid.panel {
    grid-template-columns: minmax(0, 314fr) minmax(0, 178fr);
    align-items: start;
  }

  .form-grid.panel .deck-field {
    order: 1;
  }

  .form-grid.panel .type-field {
    order: 2;
  }

  .field-select {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .field-select label,
  .label-row label {
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink);
    white-space: nowrap;
  }

  .label-mobile {
    display: none;
  }

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-height: 21px;
  }

  .type-manage {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .type-manage:hover {
    color: var(--dims-ink);
    text-decoration: underline;
  }

  .type-select-wrap {
    position: relative;
    min-width: 0;
  }

  .lock-icon {
    position: absolute;
    right: 30px;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    color: var(--dims-ink-muted);
    pointer-events: none;
  }

  @media (min-width: 768px) {
    .form-grid.page {
      grid-template-columns: minmax(0, 314fr) minmax(0, 178fr);
      align-items: start;
    }

    .form-grid.page .deck-field {
      order: 1;
    }

    .form-grid.page .type-field {
      order: 2;
    }
  }

  @media (max-width: 767px) {
    .form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--dims-space-1);
    }

    .deck-field {
      order: 2;
    }

    .type-field {
      order: 1;
    }

    .label-desktop {
      display: none;
    }

    .label-mobile {
      display: inline;
    }

    .type-manage {
      font-size: 11px;
    }
  }

  :global(html[data-device='phone']) .form-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .deck-field {
    order: 2;
  }

  :global(html[data-device='phone']) .type-field {
    order: 1;
  }

  :global(html[data-device='phone']) .label-desktop {
    display: none;
  }

  :global(html[data-device='phone']) .label-mobile {
    display: inline;
  }

  :global(html[data-device='phone']) .type-manage {
    font-size: 11px;
  }
</style>
