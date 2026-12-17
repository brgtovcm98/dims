<script lang="ts">
  import { onMount } from 'svelte';
  import AlertBanner from '../components/AlertBanner.svelte';
  import { app } from '../state/app.svelte.js';
  import { SETTINGS_TABS, settingsTabIndexForKey, type SettingsTab } from './model.js';
  import { SettingsState } from './state.svelte.js';
  import GeneralSettingsSection from './GeneralSettingsSection.svelte';
  import NoteTypesSection from './NoteTypesSection.svelte';
  import DevicesSection from './DevicesSection.svelte';
  import McpTokensSection from './McpTokensSection.svelte';
  import DataBackupSection from './DataBackupSection.svelte';

  let { tab, ontabchange }: { tab: SettingsTab; ontabchange: (tab: SettingsTab) => void } =
    $props();

  const settingsState = new SettingsState();
  let showSkeleton = $state(false);
  let tabList: HTMLDivElement | undefined = $state();
  let pendingFocusTab = $state<SettingsTab | null>(null);

  $effect(() => {
    if (!tabList) return;
    const active = tabList.querySelector<HTMLButtonElement>(`#settings-tab-${tab}`);
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  $effect(() => {
    const target = pendingFocusTab;
    if (!target || tab !== target) return;
    const button = tabList?.querySelector<HTMLButtonElement>(`#settings-tab-${target}`);
    if (!button) return;
    button.focus();
    if (typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    pendingFocusTab = null;
  });

  onMount(() => {
    app.init();
    const timer = window.setTimeout(() => (showSkeleton = true), 300);
    settingsState.start();
    return () => {
      window.clearTimeout(timer);
      settingsState.stop();
    };
  });

  function onTabKeydown(event: KeyboardEvent, index: number): void {
    const nextIndex = settingsTabIndexForKey(event.key, index);
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex];
    if (!nextTab) return;
    pendingFocusTab = nextTab.id;
    ontabchange(nextTab.id);
  }
</script>

<svelte:head>
  <title>설정 · Dims</title>
</svelte:head>

<div class="dims-page settings-page">
  <header class="head">
    <h1>설정</h1>
  </header>

  <div class="tabs" role="tablist" aria-label="설정 섹션" bind:this={tabList}>
    {#each SETTINGS_TABS as item, index (item.id)}
      <button
        type="button"
        role="tab"
        id={`settings-tab-${item.id}`}
        aria-selected={tab === item.id}
        aria-controls="settings-panel"
        tabindex={tab === item.id ? 0 : -1}
        class:active={tab === item.id}
        onclick={() => ontabchange(item.id)}
        onkeydown={(event) => onTabKeydown(event, index)}
      >
        {item.label}
      </button>
    {/each}
  </div>

  <div id="settings-panel" class="panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`}>
    {#if settingsState.legacyValuesAdjusted && settingsState.row}
      <div class="legacy-notice">
        <AlertBanner tone="warning" title="일부 값이 허용 범위를 벗어남">
          저장 전에 직접 고쳐 주세요. 이 화면에서 테마를 바꾸거나 다른 화면에서 설정을 바꿀 때에도
          허용 범위를 벗어난 값은 범위 안으로 조정되어 전송됩니다.
        </AlertBanner>
      </div>
    {/if}
    {#if showSkeleton && settingsState.loading && !settingsState.loadedAt}
      <div class="skeleton-block skeleton" aria-hidden="true"></div>
    {:else if settingsState.error && !settingsState.row}
      <AlertBanner tone="alert" title="설정을 불러오지 못했습니다">
        {settingsState.error}
      </AlertBanner>
    {:else if tab === 'types'}
      <NoteTypesSection />
    {:else if tab === 'tokens'}
      <McpTokensSection />
    {:else if tab === 'data'}
      <DataBackupSection />
    {/if}
    <GeneralSettingsSection
      {settingsState}
      active={tab === 'general' &&
        !(showSkeleton && settingsState.loading && !settingsState.loadedAt) &&
        !(settingsState.error && !settingsState.row)}
    />
    <DevicesSection
      {settingsState}
      active={tab === 'devices' &&
        !(showSkeleton && settingsState.loading && !settingsState.loadedAt) &&
        !(settingsState.error && !settingsState.row)}
    />
  </div>
</div>

<style>
  .settings-page {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .head h1 {
    font-size: var(--dims-text-28);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
  }

  .tabs {
    display: flex;
    gap: var(--dims-space-3);
    overflow-x: auto;
    padding: 0;
    white-space: nowrap;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: thin;
    border-bottom: 1px solid var(--dims-line);
  }

  .tabs button {
    flex: 0 0 auto;
    min-height: 39px;
    padding: 0 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-md);
    font-weight: 600;
  }

  .tabs button:hover {
    color: var(--dims-ink);
  }

  .tabs button.active {
    color: var(--dims-ink);
    border-bottom-color: var(--dims-ink);
    font-weight: 700;
  }

  .panel {
    min-width: 0;
  }

  .legacy-notice {
    margin-bottom: var(--dims-space-2);
  }

  .skeleton-block {
    min-height: 240px;
  }

  @media (max-width: 767px) {
    .tabs {
      gap: var(--dims-space-1);
    }

    .head h1 {
      font-size: var(--dims-text-22);
      line-height: var(--dims-leading-snug);
    }

    .tabs button {
      min-height: var(--dims-field-h);
      padding-bottom: var(--dims-space-1);
      font-size: var(--dims-text-xs);
    }
  }

  :global(html[data-device='phone']) .tabs {
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .head h1 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
  }

  :global(html[data-device='phone']) .tabs button {
    min-height: var(--dims-field-h);
    padding-bottom: var(--dims-space-1);
    font-size: var(--dims-text-xs);
  }
</style>
