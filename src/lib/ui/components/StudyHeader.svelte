<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Icon from './Icon.svelte';
  import MenuItem from './MenuItem.svelte';
  import MenuPanel from './MenuPanel.svelte';
  import StatusBar from './StatusBar.svelte';
  import { studyState } from '../state/study.svelte.js';

  let {
    moreOpen = $bindable(false),
    onedit,
    onhelp
  }: {
    moreOpen?: boolean;
    onedit: () => void;
    onhelp: () => void;
  } = $props();

  function menuAction(action: () => void | Promise<void>): void {
    void action();
  }
</script>

<header class="study-header">
  <div class="header-left">
    <button
      type="button"
      class="exit"
      aria-label="나가기"
      onclick={() => goto(resolve('/(local)'))}
    >
      <Icon name="back" size={20} /><span class="exit-label">나가기</span>
    </button>
    <span class="header-divider" aria-hidden="true"></span>
    <nav class="breadcrumb" aria-label="학습 위치">
      <span class="crumb-folder"><Icon name="folder" size={18} /></span>
      {#if studyState.groupName}
        <span class="crumb-group">{studyState.groupName}</span>
        <span class="crumb-chevron"><Icon name="chevronRight" size={15} /></span>
        <strong class="crumb-deck">{studyState.deckName}</strong>
      {:else}
        <strong class="crumb-deck">
          {studyState.deckName || studyState.targetName || '학습'}
        </strong>
      {/if}
    </nav>
  </div>
  <div class="header-actions">
    <div class="sync-status"><StatusBar compact /></div>
    {#if studyState.current}
      <button
        type="button"
        class="edit-button"
        aria-label="편집"
        title="노트 편집 (E)"
        onclick={onedit}
      >
        <Icon name="pencil" size={18} /><span class="edit-label">편집</span>
      </button>
    {/if}
    <details class="more" bind:open={moreOpen}>
      <summary aria-label="더보기"><Icon name="more" size={20} /></summary>
      <div class="menu-pop">
        <MenuPanel>
          <MenuItem onclick={() => menuAction(() => studyState.undo())}>
            <Icon name="undo" size={16} /> 되돌리기
          </MenuItem>
          <div class="menu-sep" role="separator"></div>
          <MenuItem onclick={() => menuAction(() => studyState.buryCard())}>
            <Icon name="bury" size={16} /> 카드 매장
          </MenuItem>
          <MenuItem onclick={() => menuAction(() => studyState.buryNote())}>
            <Icon name="notes" size={16} /> 노트 매장
          </MenuItem>
          <MenuItem onclick={() => menuAction(() => studyState.suspendCurrent())}>
            <Icon name="suspend" size={16} /> 보류
          </MenuItem>
          <div class="menu-sep" role="separator"></div>
          <MenuItem onclick={onhelp}>
            <Icon name="help" size={16} /> 평가 도움말
          </MenuItem>
        </MenuPanel>
      </div>
    </details>
  </div>
</header>

<style>
  .study-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-height: 80px;
    padding: 0 var(--dims-space-5);
    border-bottom: 1px solid var(--dims-line);
    background: var(--dims-canvas);
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    min-width: 0;
    flex: 1;
  }

  .exit {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: var(--dims-button-h);
    padding: 0.5rem;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink);
    font-size: 0.9375rem;
    font-weight: 500;
    white-space: nowrap;
  }

  .exit:hover {
    background: var(--dims-soft);
  }

  .header-divider {
    width: 1px;
    height: 24px;
    background: var(--dims-line);
  }

  .breadcrumb {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    color: var(--dims-body);
    font-size: 0.9375rem;
  }

  .crumb-folder {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .crumb-chevron {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .crumb-group {
    white-space: nowrap;
    color: var(--dims-body);
  }

  .crumb-deck {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--dims-ink);
    font-weight: 650;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex: 0 0 auto;
  }

  .sync-status {
    display: flex;
    align-items: center;
  }

  .sync-status :global(.status) {
    width: auto;
    min-height: 32px;
    padding: 0 0.375rem;
    font-size: var(--dims-text-sm);
  }

  .sync-status :global(.status.review) {
    color: var(--dims-ink-muted);
  }

  .sync-status :global(.status.review svg) {
    color: var(--dims-review);
  }

  .edit-button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: var(--dims-button-h);
    padding: 0 0.75rem;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .edit-button:hover {
    background: var(--dims-soft);
  }

  .more {
    position: relative;
  }

  .more summary {
    list-style: none;
    display: grid;
    place-items: center;
    width: var(--dims-button-h);
    height: var(--dims-button-h);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    cursor: pointer;
    color: var(--dims-ink);
  }

  .more summary::-webkit-details-marker {
    display: none;
  }

  .more summary:hover {
    background: var(--dims-soft);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    min-width: 194px;
  }

  .menu-sep {
    height: 1px;
    margin: 4px 0;
    background: var(--dims-line);
  }

  @media (max-width: 767px), (orientation: landscape) and (max-height: 500px) {
    .study-header {
      min-height: 56px;
      padding: 0 var(--dims-space-1);
      padding-top: env(safe-area-inset-top);
    }

    .header-left {
      gap: 0.25rem;
    }

    .exit {
      min-width: 44px;
      min-height: 44px;
      justify-content: center;
      padding: 0.5rem;
    }

    .exit-label,
    .header-divider,
    .sync-status,
    .crumb-folder,
    .crumb-chevron,
    .crumb-group {
      display: none;
    }

    .breadcrumb {
      gap: 0.25rem;
      font-size: 0.9375rem;
    }

    .header-actions {
      gap: 0.25rem;
    }

    .edit-button {
      width: 44px;
      min-height: 44px;
      justify-content: center;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--dims-ink-muted);
    }

    .edit-label {
      display: none;
    }

    .more summary {
      width: 44px;
      height: 44px;
      border: 0;
      background: transparent;
      color: var(--dims-ink-muted);
    }

    .menu-pop {
      top: calc(100% + 2px);
      min-width: 194px;
    }
  }

  @media (orientation: landscape) and (max-height: 500px) {
    .study-header {
      padding: 0 2.5rem;
      padding-top: env(safe-area-inset-top);
    }
  }
</style>
