<script lang="ts">
  import { resolve } from '$app/paths';
  import Icon from './Icon.svelte';
  import MenuItem from './MenuItem.svelte';
  import PopupMenu from './PopupMenu.svelte';
  import { hrefSuffix } from '../paths.js';

  let { groupName, onrename }: { groupName: string; onrename: () => void } = $props();
</script>

<PopupMenu label={`${groupName} 그룹 메뉴`} border="line" class="group-menu">
  {#snippet trigger()}
    <Icon name="more" />
  {/snippet}
  {#snippet children({ close })}
    <MenuItem
      role="menuitem"
      bold
      href={resolve(`/(local)/study/group${hrefSuffix({ query: { name: groupName } })}`)}
      onclick={() => close()}
    >
      <Icon name="play" />
      <span>그룹 학습</span>
    </MenuItem>
    <MenuItem
      role="menuitem"
      bold
      onclick={() => {
        close();
        onrename();
      }}
    >
      <Icon name="pencil" />
      <span>그룹 이름 변경</span>
    </MenuItem>
  {/snippet}
</PopupMenu>

<style>
  :global(.group-menu) {
    display: inline-flex;
  }

  :global(.group-menu .menu-trigger) {
    width: 32px;
    height: 32px;
  }

  :global(.group-menu .menu-trigger:hover),
  :global(.group-menu .menu-trigger[aria-expanded='true']) {
    background: var(--dims-active);
    color: var(--dims-ink);
  }

  :global(.group-menu .menu-pop) {
    min-width: 176px;
  }
</style>
