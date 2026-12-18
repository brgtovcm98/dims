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
    height: 64px;
    margin: 0 auto;
    padding: 0 1rem;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-canvas);
    color: var(--dims-ink);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .typed-answer.correct {
    color: var(--dims-review);
  }

  .typed-answer.wrong {
    color: var(--dims-danger);
  }

  .typed-diff {
    font-size: 1.125rem;
    line-height: 1.5;
    padding: 0;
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
