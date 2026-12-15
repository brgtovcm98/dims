<script lang="ts">
  import type { TypeDiffRun } from '#lib/core/render/typediff.js';

  let {
    runs,
    correct
  }: {
    runs: readonly TypeDiffRun[];
    correct: boolean;
  } = $props();
</script>

<div class="typed-answer" class:correct class:wrong={!correct} role="group" aria-label="내 답">
  <span class="typed-answer-label">내 답</span>
  <div class="typed-diff" aria-label="입력한 답 비교">
    {#each runs as run, index (index)}
      <span
        class={run.kind === 'good' ? 'typeGood' : run.kind === 'bad' ? 'typeBad' : 'typeMissed'}
      >
        {run.text}
      </span>
    {/each}
  </div>
</div>

<style>
  .typed-answer {
    width: min(504px, 100%);
    margin: 0 auto;
    padding: 0.75rem 0.9375rem;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
  }

  .typed-answer.correct {
    border-color: var(--dims-review);
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .typed-answer.wrong {
    border-color: var(--dims-border-danger);
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .typed-answer-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .typed-diff {
    font-size: 1.125rem;
    line-height: 1.5;
    padding: 0.125rem 0;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .typeGood {
    color: var(--dims-review);
  }

  .typeBad {
    color: var(--dims-danger);
    text-decoration: underline;
  }

  .typeMissed {
    color: var(--dims-learning);
    text-decoration: underline dashed;
  }
</style>
