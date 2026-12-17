<script lang="ts">
  let {
    label,
    tone = 'neutral',
    small = false,
    round = false,
    class: className = ''
  }: {
    label: string | number;
    tone?: 'neutral' | 'active' | 'success' | 'warning' | 'danger';
    small?: boolean;
    round?: boolean;
    class?: string;
  } = $props();
</script>

<span class="badge {tone} {small ? 'small' : ''} {round ? 'round' : ''} {className}">
  {label}
</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: var(--dims-badge-h);
    min-width: var(--dims-badge-h);
    padding: 0 var(--dims-badge-pad-x);
    border-radius: var(--dims-badge-radius);
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-badge-font-size);
    font-weight: var(--dims-badge-font-weight);
    line-height: 1.45;
    white-space: nowrap;
    flex: 0 0 auto;
  }

  .active {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  .success {
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .warning {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .danger {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .small {
    height: var(--dims-badge-sm-size);
    min-width: var(--dims-badge-sm-size);
    padding: 0 5px;
    border-radius: var(--dims-badge-radius);
    font-size: var(--dims-badge-sm-font-size);
  }

  .round {
    border-radius: 999px;
  }
</style>
