<script lang="ts">
  import Icon from '../components/Icon.svelte';

  let {
    mode,
    tags,
    tagInput = $bindable(''),
    suggestions,
    cardsCount,
    cardSummary,
    saving,
    isNew,
    onRemoveTag,
    onTagKeydown,
    onOpenMediaPicker
  }: {
    mode: 'page' | 'panel' | 'study';
    tags: string[];
    tagInput: string;
    suggestions: string[];
    cardsCount: number;
    cardSummary: string;
    saving: boolean;
    isNew: boolean;
    onRemoveTag: (tag: string) => void;
    onTagKeydown: (event: KeyboardEvent) => void;
    onOpenMediaPicker: () => void;
  } = $props();
</script>

<div class="tags" class:study={mode === 'study'}>
  <label class="tags-label" for="note-tags">태그</label>
  <div class="tag-box">
    <span class="tag-icon" aria-hidden="true"><Icon name="tag" /></span>
    {#if tags.length > 0}
      <div class="chips">
        {#each tags as tag (tag)}
          <span class="chip">
            {tag}
            <button type="button" onclick={() => onRemoveTag(tag)} aria-label={`${tag} 제거`}>
              ×
            </button>
          </span>
        {/each}
      </div>
    {/if}
    <input
      id="note-tags"
      bind:value={tagInput}
      onkeydown={onTagKeydown}
      placeholder={mode === 'study' ? '+ 태그 추가' : '태그 입력 후 Enter (예: 영어::구동사)'}
      list="tag-suggestions"
    />
    <datalist id="tag-suggestions">
      {#each suggestions as tag (tag)}
        <option value={tag}></option>
      {/each}
    </datalist>
  </div>
</div>

{#if mode === 'study'}
  <div class="study-media-row">
    <button type="button" class="study-media-button" onclick={onOpenMediaPicker} disabled={saving}>
      미디어 첨부 (≤20MB)
    </button>
    <span class="study-card-summary">
      연결된 카드 {cardsCount}장 · {cardSummary}
    </span>
  </div>
{:else}
  <div class="mobile-tools">
    <button type="button" class="mobile-media-button" onclick={onOpenMediaPicker}>
      미디어 첨부
    </button>
  </div>
{/if}

{#if isNew}
  <p class="persist-note">저장 후에도 덱, 노트 유형, 태그는 유지됩니다.</p>
{/if}

<style>
  .tags {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .tags-label {
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink);
  }

  .tag-box {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-height: 49px;
    padding: 6px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .tag-box:focus-within {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .tag-icon {
    display: inline-flex;
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  .chip button {
    min-height: 20px;
    padding: 0 2px;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .tag-box input {
    flex: 1 1 120px;
    min-height: 32px;
    width: auto;
    border: 0;
    padding: 0 2px;
    background: transparent;
    font-size: var(--dims-text-sm);
  }

  .tag-box input:focus-visible {
    outline: none;
  }

  .mobile-tools {
    display: none;
  }

  .mobile-media-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .persist-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  button:disabled {
    cursor: not-allowed;
  }

  @media (max-width: 767px) {
    .tag-box {
      min-height: 41px;
      padding: 4px 10px;
      gap: 4px;
    }

    .chip {
      min-height: 24px;
      font-size: var(--dims-text-xs);
    }

    .tag-box input {
      min-height: 30px;
      font-size: var(--dims-text-xs);
    }

    .mobile-tools {
      display: flex;
    }

    .persist-note {
      font-size: var(--dims-text-xs);
    }
  }

  :global(html[data-device='phone']) .tag-box {
    min-height: 41px;
    padding: 4px 10px;
    gap: 4px;
  }

  :global(html[data-device='phone']) .chip {
    min-height: 24px;
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .tag-box input {
    min-height: 30px;
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .mobile-tools {
    display: flex;
  }

  :global(html[data-device='phone']) .persist-note {
    font-size: var(--dims-text-xs);
  }

  .tags.study {
    gap: 6px;
  }

  .tags.study .tag-box {
    min-height: 40px;
    padding: 4px var(--dims-space-1);
    gap: 4px;
  }

  .tags.study .chip {
    min-height: 24px;
    font-size: var(--dims-text-xs);
  }

  .tags.study .tag-box input {
    min-height: 28px;
    font-size: var(--dims-text-xs);
  }

  .study-media-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
    min-width: 0;
  }

  .study-media-button {
    display: inline-flex;
    align-items: center;
    min-height: 34px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .study-media-button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .study-media-button:disabled {
    opacity: 0.5;
  }

  .study-card-summary {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }
</style>
