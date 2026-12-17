<script lang="ts">
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import { formatStudyTimeDetailed } from '../format.js';

  let {
    title,
    body,
    stats,
    newPerDay,
    reviewsPerDay,
    showLimit = true,
    limitMessage = '',
    onhome
  }: {
    title: string;
    body: string;
    stats: { reviewed: number; studyMs: number; again: number };
    newPerDay: number;
    reviewsPerDay: number;
    showLimit?: boolean;
    limitMessage?: string;
    onhome: () => void;
  } = $props();
</script>

<section class="completion-card" aria-label="학습 완료">
  <span class="done-icon"><Icon name="check" size={30} /></span>
  <h1>{title}</h1>
  <p class="completion-body">{body}</p>
  <dl class="completion-stats" aria-label="이번 학습">
    <div>
      <dt>학습한 카드</dt>
      <dd>{stats.reviewed}장</dd>
    </div>
    <div>
      <dt>학습 시간</dt>
      <dd>{formatStudyTimeDetailed(stats.studyMs)}</dd>
    </div>
    <div>
      <dt>다시</dt>
      <dd>{stats.again}장</dd>
    </div>
  </dl>
  {#if showLimit}
    <p class="limit-chip">
      오늘 일일 한도 · 신규 {newPerDay}장 / 복습 {reviewsPerDay}장 범위 내 완료
    </p>
  {/if}
  {#if limitMessage}
    <p class="limit-message">{limitMessage}</p>
  {/if}
  <div class="completion-action">
    <Button variant="primary" onclick={onhome}>홈으로</Button>
  </div>
</section>

<style>
  .completion-card {
    margin: auto;
    width: 100%;
    max-width: 808px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-2);
    text-align: center;
    padding: 3.5rem 3rem 2.5rem;
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
  }

  .done-icon {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  h1 {
    font-size: var(--dims-text-26);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-snug);
    color: var(--dims-ink);
  }

  .completion-body {
    color: var(--dims-ink-muted);
    font-size: 1rem;
    line-height: 1.5;
  }

  .completion-stats {
    width: min(624px, 100%);
    margin: var(--dims-space-2) 0 0;
    padding: var(--dims-space-2) 0;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    background: var(--dims-soft);
    border-radius: 0.75rem;
  }

  .completion-stats > div {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0 var(--dims-space-1);
  }

  .completion-stats > div + div {
    border-left: 1px solid var(--dims-line);
  }

  .completion-stats dt {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .completion-stats dd {
    margin: 0;
    color: var(--dims-ink);
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.35;
  }

  .limit-chip {
    padding: 0.5rem 0.875rem;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.5;
  }

  .limit-message {
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
  }

  .completion-action {
    margin-top: var(--dims-space-2);
  }

  .completion-action :global(.btn) {
    min-width: 11.5rem;
    min-height: 40px;
  }

  @media (max-width: 767px) {
    .completion-card {
      padding: 2.5rem var(--dims-space-2) var(--dims-space-3);
    }

    .completion-stats {
      padding: var(--dims-space-2) 0;
    }

    .completion-stats dd {
      font-size: 1.25rem;
    }

    .completion-action :global(.btn) {
      min-height: 44px;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    .completion-card {
      margin: 0 auto;
      padding: var(--dims-space-3) var(--dims-space-2);
      gap: var(--dims-space-1);
    }

    .done-icon {
      width: 44px;
      height: 44px;
    }

    .completion-stats {
      margin-top: var(--dims-space-1);
      padding: var(--dims-space-1) 0;
    }
  }
</style>
