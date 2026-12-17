<script lang="ts">
  import type { DimsDB } from '../../client/index.js';
  import CardView from '../components/CardView.svelte';
  import type { FirstCardPreview } from './note-type-preview.js';

  let {
    preview,
    db,
    online
  }: {
    preview: FirstCardPreview | null;
    db: DimsDB;
    online: boolean;
  } = $props();
</script>

<section class="first-template" aria-label="첫 카드 템플릿">
  <h2>첫 카드 템플릿</h2>
  {#if preview}
    <div class="first-template-card dims-card">
      <div class="first-face">
        <span class="face-label">앞면</span>
        <div class="face-preview">
          {#key preview.mode}
            <CardView
              html={preview.front}
              mode={preview.mode}
              face="front"
              css={preview.css}
              {db}
              {online}
            />
          {/key}
        </div>
      </div>
      <div class="first-face back-face">
        <span class="face-label">뒷면</span>
        <div class="face-preview">
          {#key preview.mode}
            <CardView
              html={preview.back}
              mode={preview.mode}
              face="back"
              css={preview.css}
              {db}
              {online}
            />
          {/key}
        </div>
      </div>
    </div>
  {:else}
    <p class="muted">템플릿 미리보기를 만들 수 없습니다.</p>
  {/if}
  <p class="muted small">유형을 만든 후에도 필드와 템플릿을 추가할 수 있습니다.</p>
</section>

<style>
  .first-template {
    display: grid;
    gap: 0.75rem;
  }

  .first-template h2 {
    font-size: var(--dims-text-lg);
    font-weight: 700;
  }

  .first-template-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    padding: var(--dims-space-3);
    gap: var(--dims-space-3);
    min-height: 146px;
  }

  .first-face {
    display: grid;
    align-content: start;
    gap: 0.75rem;
    min-width: 0;
  }

  .back-face {
    padding-left: var(--dims-space-3);
    border-left: 1px solid var(--dims-line);
  }

  .face-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .face-preview {
    min-width: 0;
  }

  .small {
    font-size: var(--dims-text-sm);
  }

  @media (max-width: 767px) {
    .first-template-card {
      grid-template-columns: minmax(0, 1fr);
      padding: var(--dims-space-2);
      gap: var(--dims-space-2);
    }

    .back-face {
      padding-left: 0;
      padding-top: var(--dims-space-2);
      border-left: 0;
      border-top: 1px solid var(--dims-line);
    }
  }

  :global(html[data-device='phone']) .first-template-card {
    grid-template-columns: minmax(0, 1fr);
    padding: var(--dims-space-2);
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .back-face {
    padding-left: 0;
    padding-top: var(--dims-space-2);
    border-left: 0;
    border-top: 1px solid var(--dims-line);
  }
</style>
