<script lang="ts">
  import { onMount } from 'svelte';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Tabs from '../components/Tabs.svelte';
  import { app } from '../state/app.svelte.js';
  import { SETTINGS_TABS, type SettingsTab } from './model.js';
  import { SettingsState } from './state.svelte.js';
  import GeneralSettingsSection from './GeneralSettingsSection.svelte';
  import NoteTypeList from '../notetypes/NoteTypeList.svelte';
  import DevicesSection from './DevicesSection.svelte';
  import McpTokensSection from './McpTokensSection.svelte';
  import DataBackupSection from './DataBackupSection.svelte';

  let { tab, ontabchange }: { tab: SettingsTab; ontabchange: (tab: SettingsTab) => void } =
    $props();

  const settingsState = new SettingsState();
  let showSkeleton = $state(false);
  const tabItems = SETTINGS_TABS.map((item) => ({
    id: item.id,
    label: item.label,
    phoneLabel: item.phoneLabel,
    idAttr: `settings-tab-${item.id}`,
    controls: 'settings-panel'
  }));

  onMount(() => {
    app.init();
    const timer = window.setTimeout(() => (showSkeleton = true), 300);
    settingsState.start();
    return () => {
      window.clearTimeout(timer);
      settingsState.stop();
    };
  });
</script>

<svelte:head>
  <title>설정 · Dims</title>
</svelte:head>

<div class="dims-page settings-page">
  <header class="head">
    <h1>설정</h1>
  </header>

  <Tabs
    items={tabItems}
    value={tab}
    onchange={(id) => ontabchange(id as SettingsTab)}
    size="sm"
    ariaLabel="설정 섹션"
  />

  <div id="settings-panel" class="panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`}>
    {#if tab === 'types'}
      <NoteTypeList />
    {:else}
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
      {:else if tab === 'tokens'}
        <McpTokensSection />
      {:else if tab === 'data'}
        <DataBackupSection />
      {/if}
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
    .head h1 {
      font-size: var(--dims-text-22);
      line-height: var(--dims-leading-snug);
    }
  }

  :global(html[data-device='phone']) .head h1 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
  }
</style>
