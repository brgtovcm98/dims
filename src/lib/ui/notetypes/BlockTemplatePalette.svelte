<script lang="ts">
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import Icon from '../components/Icon.svelte';
  import { blockKindLabel } from './block-editor.js';
  import type { TemplateFace } from './block-templates.js';

  let {
    definition,
    readonly,
    mobileHidden,
    placedOn,
    onAddField
  }: {
    definition: NoteTypeDefinition;
    readonly: boolean;
    mobileHidden: boolean;
    placedOn: (face: TemplateFace, fieldId: string) => boolean;
    onAddField: (fieldId: string, face: TemplateFace) => void;
  } = $props();
</script>

<aside class="palette-pane" class:mobile-hidden={mobileHidden} aria-label="필드">
  <div class="pane-head">
    <h3>필드</h3>
  </div>
  {#if definition.fields.length === 0}
    <p class="muted small">필드가 없습니다. 필드 탭에서 필드를 추가하세요.</p>
  {:else}
    <ul class="field-list">
      {#each definition.fields as field (field.id)}
        <li
          class="field-row"
          title={`${field.required ? '필수' : '선택'} · ${blockKindLabel(field.kind)}`}
        >
          <div class="field-main" role="group" aria-label={`${field.name || field.id} 필드`}>
            <span class="field-kind-icon" aria-hidden="true">
              {#if field.kind === 'image'}
                <Icon name="image" size={15} />
              {:else if field.kind === 'audio'}
                <Icon name="audio" size={15} />
              {:else}
                T
              {/if}
            </span>
            <strong>{field.name || field.id}</strong>
          </div>
          <div class="field-add-actions">
            <button
              type="button"
              disabled={readonly || placedOn('front', field.id)}
              onclick={() => onAddField(field.id, 'front')}
            >
              앞면에 추가
            </button>
            <button
              type="button"
              disabled={readonly || placedOn('back', field.id)}
              onclick={() => onAddField(field.id, 'back')}
            >
              뒷면에 추가
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</aside>

<style>
  .palette-pane {
    min-width: 0;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
  }

  .pane-head {
    padding: 12px var(--dims-space-2);
  }

  .pane-head h3 {
    margin: 0;
    font-size: var(--dims-text-16);
    font-weight: 700;
    line-height: 1.4;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .field-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .field-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px var(--dims-space-1);
    min-height: 43px;
    padding: 6px var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
  }

  .field-main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 6rem;
    min-width: 0;
  }

  .field-main strong {
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: var(--dims-text-sm);
  }

  .field-kind-icon {
    display: inline-grid;
    place-items: center;
    width: 16px;
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
    font-size: 11px;
  }

  .field-add-actions {
    display: flex;
    gap: 3px;
    flex: 0 0 auto;
    max-width: 100%;
    flex-wrap: wrap;
    margin-inline-start: auto;
  }

  .field-add-actions button {
    min-height: 26px;
    padding: 0 5px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: 10px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .field-add-actions button:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .field-add-actions button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  @media (max-width: 767px) {
    .mobile-hidden {
      display: none;
    }

    .field-row {
      padding: 5px var(--dims-space-1);
    }

    .field-add-actions button {
      min-height: 30px;
      padding: 0 6px;
      font-size: 10px;
    }
  }

  :global(html[data-device='phone']) .mobile-hidden {
    display: none;
  }

  :global(html[data-device='phone']) .field-row {
    padding: 5px var(--dims-space-1);
  }

  :global(html[data-device='phone']) .field-add-actions button {
    min-height: 30px;
    padding: 0 6px;
    font-size: 10px;
  }
</style>
