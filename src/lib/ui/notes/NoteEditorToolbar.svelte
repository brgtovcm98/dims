<script lang="ts">
  import type { MarkdownFormat } from './editor.js';
  import Icon from '../components/Icon.svelte';

  let {
    selectedTypeId,
    onInsertMarkdown,
    onOpenMedia,
    onInsertCloze
  }: {
    selectedTypeId: string;
    onInsertMarkdown: (format: MarkdownFormat) => void;
    onOpenMedia: (kind?: 'image' | 'audio') => void;
    onInsertCloze: () => void;
  } = $props();
</script>

<div class="format-toolbar" role="toolbar" aria-label="서식과 첨부">
  <button
    type="button"
    class="tb-btn bold"
    aria-label="굵게"
    title="굵게 (**텍스트**)"
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onInsertMarkdown('bold')}
  >
    B
  </button>
  <button
    type="button"
    class="tb-btn italic"
    aria-label="기울임"
    title="기울임 (*텍스트*)"
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onInsertMarkdown('italic')}
  >
    I
  </button>
  <button
    type="button"
    class="tb-btn code"
    aria-label="코드"
    title="코드 (`텍스트`)"
    onmousedown={(event) => event.preventDefault()}
    onclick={() => onInsertMarkdown('code')}
  >
    &lt;/&gt;
  </button>
  <span class="tb-divider" aria-hidden="true"></span>
  <button type="button" class="tb-btn labeled" onclick={() => onOpenMedia('image')}>
    <Icon name="image" />
    <span>이미지</span>
  </button>
  <button type="button" class="tb-btn labeled" onclick={() => onOpenMedia('audio')}>
    <Icon name="audio" />
    <span>오디오</span>
  </button>
  {#if selectedTypeId === 'cloze'}
    <button
      type="button"
      class="cloze-btn"
      onmousedown={(event) => event.preventDefault()}
      onclick={onInsertCloze}
    >
      <span aria-hidden="true">[…]</span> 클로즈
    </button>
  {/if}
  <span class="tb-kind">Markdown</span>
</div>

<style>
  .format-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 2px;
    height: var(--dims-field-box-header-h);
    padding: 0 10px;
    overflow-x: auto;
    overflow-y: hidden;
    background: var(--dims-soft);
    border-bottom: 1px solid var(--dims-line);
    border-radius: var(--dims-field-box-radius) var(--dims-field-box-radius) 0 0;
    scrollbar-width: thin;
  }

  .tb-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    min-width: 32px;
    padding: 0 var(--dims-space-1);
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .tb-btn:hover:not(:disabled) {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .tb-btn.bold {
    font-weight: 800;
  }

  .tb-btn.italic {
    font-style: italic;
    font-weight: 700;
  }

  .tb-btn.code {
    font-family: var(--dims-font-mono);
    font-size: 12px;
  }

  .tb-btn.labeled {
    padding: 0 var(--dims-space-1);
    font-weight: 500;
  }

  .tb-btn.labeled :global(svg) {
    color: var(--dims-ink-muted);
  }

  .tb-divider {
    width: 1px;
    height: 20px;
    margin: 0 6px;
    background: var(--dims-line);
  }

  .cloze-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .cloze-btn:hover {
    background: var(--dims-tint);
  }

  .tb-kind {
    margin-left: auto;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    padding-left: var(--dims-space-1);
  }

  @media (max-width: 767px) {
    .format-toolbar {
      display: none;
    }
  }

  :global(html[data-device='phone']) .format-toolbar {
    display: none;
  }
</style>
