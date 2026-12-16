<script lang="ts">
  import MenuItem from '../MenuItem.svelte';

  let {
    href,
    role,
    danger = false,
    bold = false,
    disabled = false,
    onclick
  }: {
    href?: string;
    role?: string;
    danger?: boolean;
    bold?: boolean;
    disabled?: boolean;
    onclick?: (event: MouseEvent) => void;
  } = $props();
</script>

<MenuItem {href} {role} {danger} {bold} {disabled} aria-label="하네스 항목" {onclick}>
  <span data-testid="item-label">항목</span>
</MenuItem>
