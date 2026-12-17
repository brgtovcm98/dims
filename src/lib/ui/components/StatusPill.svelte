<script lang="ts">
  let {
    label,
    tone = 'neutral',
    class: className = ''
  }: {
    label: string;
    tone?: 'neutral' | 'active' | 'learning' | 'review' | 'danger';
    class?: string;
  } = $props();
</script>

<span class="pill {tone} {className}">{label}</span>

<style>
  .pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--dims-status-pill-h);
    min-height: var(--dims-status-pill-h);
    padding: 0 var(--dims-status-pill-pad-x);
    border-radius: var(--dims-status-pill-radius);
    font-size: var(--dims-status-pill-font-size);
    font-weight: var(--dims-status-pill-font-weight);
    line-height: 1.45;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    white-space: nowrap;
  }

  .active {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .learning {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .review {
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .danger {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }
</style>
