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
    min-height: 24px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    font-size: var(--dims-text-xs);
    font-weight: 600;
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
