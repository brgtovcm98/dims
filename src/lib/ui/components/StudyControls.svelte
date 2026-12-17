<script lang="ts">
  import type { Rating } from 'ts-fsrs';
  import Icon from './Icon.svelte';
  import RatingBar from './RatingBar.svelte';
  import { studyState } from '../state/study.svelte.js';
  import type { RatingInterval } from '../types.js';

  let {
    isType,
    inputUnlocked,
    intervals,
    onreveal,
    onrate,
    onhelp
  }: {
    isType: boolean;
    inputUnlocked: boolean;
    intervals: readonly RatingInterval[];
    onreveal: () => void;
    onrate: (rating: Rating) => void;
    onhelp: () => void;
  } = $props();
</script>

<section class="controls" aria-label="학습 조작">
  {#if !studyState.revealed}
    <button type="button" class="reveal-button" aria-label="정답 보기" onclick={onreveal}>
      <span>정답 보기</span>
      <span class="key-hint" aria-hidden="true">{isType ? 'Enter' : 'Space'}</span>
    </button>
  {:else}
    <div class="rating-controls">
      <RatingBar
        {intervals}
        disabled={!inputUnlocked || studyState.loading}
        onrate={(rating) => onrate(rating)}
      />
      <button type="button" class="help-link" onclick={onhelp}>
        <Icon name="help" size={15} /> 평가 도움말
      </button>
    </div>
  {/if}
</section>

<style>
  .controls {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    margin-top: 0.5rem;
    padding: 0;
    background: transparent;
    border: 0;
  }

  .reveal-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    width: 240px;
    max-width: 100%;
    min-height: var(--dims-button-reveal-h);
    padding: 0 1rem;
    border: 1px solid transparent;
    border-radius: var(--dims-button-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight-bold);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
  }

  .reveal-button:hover {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .key-hint {
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    padding: 0 0.5rem;
    border-radius: 0.25rem;
    background: color-mix(in srgb, var(--dims-on-primary) 18%, transparent);
    color: var(--dims-on-primary);
    font-size: 0.6875rem;
    font-weight: 500;
  }

  .rating-controls {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
  }

  .help-link {
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    padding: 0.5rem 0.25rem;
    white-space: nowrap;
  }

  .help-link:hover {
    color: var(--dims-ink);
  }

  @media (max-width: 767px), (orientation: landscape) and (max-height: 500px) {
    .reveal-button {
      width: 100%;
    }

    .controls {
      position: sticky;
      bottom: 0;
      z-index: 10;
      margin-top: 0;
      padding: var(--dims-space-1) 0 calc(var(--dims-space-2) + env(safe-area-inset-bottom));
      background: var(--dims-canvas);
    }

    .help-link {
      display: none;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    .controls {
      grid-column: 2;
      grid-row: 2;
      align-self: center;
      justify-content: center;
      position: static;
      width: 212px;
      margin-top: 0;
      padding: 0;
      background: transparent;
    }
  }
</style>
