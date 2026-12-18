<script lang="ts">
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import type { RenderFacesResult } from '../../core/render/index.js';
  import CardView from '../components/CardView.svelte';
  import Icon from '../components/Icon.svelte';
  import type { BlockTemplateAvailability, TemplateFace } from './block-templates.js';

  let {
    definition,
    preview,
    availability,
    availabilityMessage,
    previewFace,
    selectedIndex,
    mobileHidden,
    online,
    onPreviewFaceChange
  }: {
    definition: NoteTypeDefinition;
    preview: RenderFacesResult | null;
    availability: BlockTemplateAvailability | null;
    availabilityMessage: string;
    previewFace: TemplateFace;
    selectedIndex: number;
    mobileHidden: boolean;
    online: boolean;
    onPreviewFaceChange: (face: TemplateFace) => void;
  } = $props();
</script>

<section class="preview-pane" class:mobile-hidden={mobileHidden} aria-label="미리보기">
  <div class="preview-head">
    <div class="preview-title">
      <Icon name="eye" size={18} />
      <h3>카드 미리보기</h3>
    </div>
    <span class="preview-index">{selectedIndex + 1} / {definition.templates.length}</span>
  </div>
  <div class="preview-face-toggle" role="group" aria-label="미리보기 면 전환">
    <button
      type="button"
      class:active={previewFace === 'front'}
      aria-pressed={previewFace === 'front'}
      onclick={() => onPreviewFaceChange('front')}
    >
      앞면
    </button>
    <button
      type="button"
      class:active={previewFace === 'back'}
      aria-pressed={previewFace === 'back'}
      onclick={() => onPreviewFaceChange('back')}
    >
      뒷면
    </button>
  </div>
  {#if availability}
    <p class="status" class:warning={!availability.generatesCard} role="status">
      {#if availability.generatesCard}
        이 예시 값으로 카드가 생성됩니다.
      {:else}
        {availabilityMessage}
      {/if}
    </p>
  {/if}
  {#if preview}
    <div class="preview-stage">
      <CardView
        html={previewFace === 'front' ? preview.front : preview.back}
        mode={preview.mode}
        face={previewFace}
        css={preview.mode === 'html' ? definition.css : ''}
        {online}
      />
    </div>
  {:else}
    <p class="muted small">미리보기할 방향이 없습니다.</p>
  {/if}
  <p class="muted small preview-note">값이 없는 선택 필드는 카드에서 숨깁니다.</p>
</section>

<style>
  .preview-pane {
    min-width: 0;
    min-height: 573px;
    background: var(--dims-soft);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-lg);
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .preview-title {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--dims-ink);
  }

  .preview-title h3 {
    margin: 0;
    font-size: var(--dims-text-sm);
    font-weight: 700;
  }

  .preview-index {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .preview-face-toggle {
    display: inline-flex;
    align-self: flex-start;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .preview-face-toggle button {
    min-height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .preview-face-toggle button.active {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .status {
    margin: 0;
    padding: var(--dims-space-1) 10px;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
  }

  .status.warning {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .preview-stage {
    flex: 1;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    padding: var(--dims-space-3) var(--dims-space-2);
    min-height: 280px;
  }

  .preview-note {
    margin: 0;
    text-align: center;
  }

  @media (max-width: 767px) {
    .preview-pane {
      min-height: 0;
      padding: var(--dims-space-2);
    }

    .mobile-hidden {
      display: none;
    }

    .preview-face-toggle {
      align-self: stretch;
      justify-content: center;
    }

    .preview-face-toggle button {
      flex: 1;
      min-height: 34px;
    }
  }

  :global(html[data-device='phone']) .preview-pane {
    min-height: 0;
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .mobile-hidden {
    display: none;
  }

  :global(html[data-device='phone']) .preview-face-toggle {
    align-self: stretch;
    justify-content: center;
  }

  :global(html[data-device='phone']) .preview-face-toggle button {
    flex: 1;
    min-height: 34px;
  }
</style>
