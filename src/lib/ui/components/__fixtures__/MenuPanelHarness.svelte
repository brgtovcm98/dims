<script lang="ts">
  import MenuPanel from '../MenuPanel.svelte';

  let {
    role,
    border,
    onkeydown
  }: {
    role?: string;
    border?: 'default' | 'line';
    onkeydown?: (event: KeyboardEvent) => void;
  } = $props();
</script>

<MenuPanel
  {role}
  {border}
  id="harness-menu"
  class="extra"
  aria-label="하네스 메뉴"
  tabindex={-1}
  {onkeydown}
>
  <button type="button" role="menuitem">첫 항목</button>
  <span data-testid="child">둘째</span>
</MenuPanel>
