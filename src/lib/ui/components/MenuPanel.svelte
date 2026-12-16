<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
    border?: 'default' | 'line';
    class?: string;
    children?: Snippet;
  }

  let { border = 'default', class: className = '', children, ...rest }: Props = $props();
</script>

<div class="menu-panel {className}" class:line={border === 'line'} {...rest}>
  {@render children?.()}
</div>

<style>
  .menu-panel {
    display: flex;
    flex-direction: column;
    gap: var(--dims-menu-panel-gap);
    padding: var(--dims-menu-panel-padding);
    background: var(--dims-paper);
    border: 1px solid var(--dims-menu-panel-border-color);
    border-radius: var(--dims-menu-panel-radius);
    box-shadow: var(--dims-shadow-popover);
  }

  .menu-panel.line {
    border-color: var(--dims-line);
  }
</style>
