<script lang="ts">
  import Icon from '../Icon.svelte';
  import MenuItem from '../MenuItem.svelte';
  import PopupMenu from '../PopupMenu.svelte';

  let {
    label = '테스트 메뉴',
    align = 'right',
    border = 'default',
    onaction = () => undefined,
    disabledIndices = []
  }: {
    label?: string;
    align?: 'right' | 'left';
    border?: 'default' | 'line';
    onaction?: (action: string) => void;
    disabledIndices?: number[];
  } = $props();
</script>

<PopupMenu {label} {align} {border} class="harness-menu">
  {#snippet trigger()}
    <Icon name="more" />
  {/snippet}
  {#snippet children({ close })}
    <MenuItem
      role="menuitem"
      disabled={disabledIndices.includes(0)}
      onclick={() => {
        close();
        onaction('first');
      }}
    >
      첫 항목
    </MenuItem>
    <MenuItem
      role="menuitem"
      disabled={disabledIndices.includes(1)}
      onclick={() => {
        close();
        onaction('second');
      }}
    >
      둘째 항목
    </MenuItem>
    <MenuItem
      role="menuitem"
      disabled={disabledIndices.includes(2)}
      onclick={() => {
        close();
        onaction('third');
      }}
    >
      셋째 항목
    </MenuItem>
  {/snippet}
</PopupMenu>
<div data-testid="outside">바깥</div>
