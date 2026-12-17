<script lang="ts">
  import type { CardRow, NoteRow } from '../../client/db/tables.js';
  import Icon from '../components/Icon.svelte';

  let {
    mode,
    original,
    deleteReady,
    saving,
    cards,
    cardSummaryDot,
    cardSummary,
    showApplyButton,
    currentVersion,
    loadedVersionId,
    onDeleteClick,
    onStartVersionApply
  }: {
    mode: 'page' | 'panel' | 'study';
    original: NoteRow | null;
    deleteReady: boolean;
    saving: boolean;
    cards: CardRow[];
    cardSummaryDot: string;
    cardSummary: string;
    showApplyButton: boolean;
    currentVersion: string;
    loadedVersionId: string;
    onDeleteClick: () => void;
    onStartVersionApply: () => void;
  } = $props();
</script>

<div class="left-footer">
  {#if original}
    <button
      type="button"
      class="delete-link"
      onclick={onDeleteClick}
      disabled={saving || !deleteReady}
      title={deleteReady ? undefined : '삭제 동작 연결 대기 중'}
    >
      <Icon name="trash" /> 노트 삭제
    </button>
  {/if}
  {#if mode === 'panel' && original}
    <span class="card-status-chip">
      <span>연결된 카드 {cards.length}장</span>
      <span class="state-dot {cardSummaryDot}" aria-hidden="true"></span>
      <span>{cardSummary}</span>
    </span>
  {/if}
  <div class="version-slot">
    {#if showApplyButton}
      <span class="version-notice">새 버전이 있습니다.</span>
      <button
        type="button"
        class="btn secondary apply-btn"
        onclick={onStartVersionApply}
        disabled={saving}
      >
        새 버전 적용
      </button>
    {:else if currentVersion && currentVersion !== loadedVersionId && !original}
      <span class="version-notice">현재 버전 {currentVersion}</span>
    {/if}
  </div>
</div>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid transparent;
    border-radius: var(--dims-button-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    cursor: pointer;
    white-space: nowrap;
  }

  .btn.secondary {
    border-color: var(--dims-border);
  }

  .btn.secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .btn:disabled,
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  @media (max-width: 767px) {
    .btn {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .btn {
    min-height: var(--dims-field-h);
  }

  .card-status-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 10px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .card-status-chip .state-dot {
    margin-right: 0;
  }

  .state-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--dims-ink-muted);
    vertical-align: middle;
  }

  .state-dot.none {
    background: transparent;
  }

  .state-dot.new {
    background: var(--dims-ink);
  }

  .state-dot.learning {
    background: var(--dims-learning);
  }

  .state-dot.review {
    background: var(--dims-review);
  }

  .left-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    min-height: 38px;
  }

  .delete-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 38px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--dims-danger);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .delete-link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .version-slot {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    margin-left: auto;
  }

  .version-notice {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .apply-btn {
    min-height: 36px;
  }

  @media (max-width: 767px) {
    .left-footer {
      gap: var(--dims-space-1);
    }

    .version-slot {
      flex-wrap: wrap;
    }
  }

  :global(html[data-device='phone']) .left-footer {
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .version-slot {
    flex-wrap: wrap;
  }
</style>
