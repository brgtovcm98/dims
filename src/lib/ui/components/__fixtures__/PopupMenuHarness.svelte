<script lang="ts">
  import Icon from '../Icon.svelte';
  import MenuItem from '../MenuItem.svelte';
  import PopupMenu from '../PopupMenu.svelte';

  let {
    label = '테스트 메뉴',
    align = 'right',
    border = 'default',
    onaction = () => undefined,
    disabledIndices = [],
    itemRoles = ['menuitem', 'menuitem', 'menuitem'],
    withInput = false,
    upward = false,
    onfirstfocus,
    onopen,
    onclose
  }: {
    label?: string;
    align?: 'right' | 'left';
    border?: 'default' | 'line';
    onaction?: (action: string) => void;
    disabledIndices?: number[];
    itemRoles?: string[];
    withInput?: boolean;
    upward?: boolean;
    onfirstfocus?: () => void;
    onopen?: (elements: { trigger: HTMLButtonElement; menu: HTMLElement }) => void;
    onclose?: () => void;
  } = $props();

  let parentOpen = $state(false);
  let menuUp = $state(false);

  function handleOpen(elements: { trigger: HTMLButtonElement; menu: HTMLElement }): void {
    menuUp = upward;
    onopen?.(elements);
  }

  function handleClose(): void {
    menuUp = false;
    onclose?.();
  }
</script>

<PopupMenu
  {label}
  {align}
  {border}
  bind:open={parentOpen}
  onopen={handleOpen}
  onclose={handleClose}
  class={`harness-menu${menuUp ? ' up' : ''}`}
>
  {#snippet trigger()}
    <Icon name="more" />
  {/snippet}
  {#snippet children({ close })}
    {#if withInput}
      <label class="menu-input-field">
        <span>메뉴 입력</span>
        <input type="text" aria-label="메뉴 입력" />
      </label>
    {/if}
    <MenuItem
      role={itemRoles[0] ?? 'menuitem'}
      disabled={disabledIndices.includes(0)}
      onfocus={() => onfirstfocus?.()}
      onclick={() => {
        close();
        onaction('first');
      }}
    >
      첫 항목
    </MenuItem>
    <MenuItem
      role={itemRoles[1] ?? 'menuitem'}
      disabled={disabledIndices.includes(1)}
      onclick={() => {
        close();
        onaction('second');
      }}
    >
      둘째 항목
    </MenuItem>
    <MenuItem
      role={itemRoles[2] ?? 'menuitem'}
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
<button
  type="button"
  data-testid="outside-removing"
  onclick={(event) => (event.currentTarget as HTMLElement).remove()}
>
  바깥 제거
</button>
<button
  type="button"
  data-testid="parent-open"
  onclick={(event) => {
    event.stopPropagation();
    parentOpen = true;
  }}
>
  부모 열기
</button>
<button
  type="button"
  data-testid="parent-close"
  onclick={(event) => {
    event.stopPropagation();
    parentOpen = false;
  }}
>
  부모 닫기
</button>
