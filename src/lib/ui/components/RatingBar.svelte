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
  {#each ordered as rating, index (rating)}
    <button
      type="button"
      class="rating rating-{rating}"
      {disabled}
      onclick={() => onrate(rating)}
      aria-label={`${labels[rating]} ${formatInterval(byRating.get(rating) ?? 0)} 후`}
    >
      <span class="label">{labels[rating]}</span>
      <span class="interval">{formatInterval(byRating.get(rating) ?? 0)} 후</span>
      <span class="badge" aria-hidden="true">{index + 1}</span>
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
    position: relative;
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

  .badge {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    display: none;
    min-width: 1rem;
    height: 1rem;
    padding: 0 0.25rem;
    place-items: center;
    border-radius: 0.25rem;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1;
  }

  .label {
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
  }

  .interval {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .rating-1 .label {
    color: var(--dims-danger);
  }

  .rating-2 .label {
    color: var(--dims-learning);
  }

  .rating-3 .label,
  .rating-4 .label {
    color: var(--dims-review);
  }

  @media (max-width: 767px) {
    .rating {
      min-height: 64px;
      padding: var(--dims-space-1) 4px;
    }
  }

  @media (min-width: 768px) {
    .ratings {
      grid-template-columns: repeat(4, var(--dims-rating-w));
      gap: 0.75rem;
      justify-content: center;
    }

    .badge {
      display: inline-grid;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    .badge {
      display: none;
    }

    .ratings {
      grid-template-columns: repeat(2, 101px);
      gap: 0.625rem;
      justify-content: center;
    }

    .rating {
      min-height: 74px;
      width: 101px;
      padding: var(--dims-space-1) 4px;
    }
  }
</style>
