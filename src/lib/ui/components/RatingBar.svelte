<script lang="ts">
  import { Rating } from 'ts-fsrs';
  import { formatInterval } from '../format.js';
  import type { RatingInterval } from '../types.js';

  let {
    intervals,
    disabled = false,
    onrate
  }: {
    intervals: readonly RatingInterval[];
    disabled?: boolean;
    onrate: (rating: Rating) => void;
  } = $props();

  const labels: Record<number, string> = {
    [Rating.Again]: '다시',
    [Rating.Hard]: '어려움',
    [Rating.Good]: '좋음',
    [Rating.Easy]: '쉬움'
  };

  const ordered = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];
  const byRating = $derived(new Map(intervals.map((item) => [item.rating, item.intervalMs])));
</script>

<div class="ratings" role="group" aria-label="평가">
  {#each ordered as rating (rating)}
    <button
      type="button"
      class="rating rating-{rating}"
      {disabled}
      onclick={() => onrate(rating)}
      aria-label={`${labels[rating]} ${formatInterval(byRating.get(rating) ?? 0)} 후`}
    >
      <span class="label">{labels[rating]}</span>
      <span class="interval">{formatInterval(byRating.get(rating) ?? 0)} 후</span>
    </button>
  {/each}
</div>

<style>
  .ratings {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--dims-space-1);
    width: 100%;
  }

  .rating {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-height: var(--dims-rating-h);
    padding: 6px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .rating:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .rating:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .label {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .interval {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .rating-1 .label {
    color: var(--dims-danger);
  }

  .rating-3 .label {
    color: var(--dims-review);
  }

  @media (min-width: 768px) {
    .ratings {
      grid-template-columns: repeat(4, var(--dims-rating-w));
      justify-content: center;
    }
  }
</style>
