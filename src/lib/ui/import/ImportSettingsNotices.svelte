<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
</script>

{#if flow.conflictMessage}
  <AlertBanner tone="warning" title="버전이 변경되었습니다">
    {flow.conflictMessage}
  </AlertBanner>
{/if}
{#if flow.settingsError}
  <AlertBanner tone="alert" title="설정을 다시 적용하지 못했습니다">
    {flow.settingsError}
    {#snippet action()}
      <Button variant="secondary" onclick={() => void flow.refreshFromPreview()}>다시 시도</Button>
    {/snippet}
  </AlertBanner>
{/if}
{#if flow.previewError}
  <AlertBanner tone="alert" title="미리보기를 만들지 못했습니다">
    {flow.previewError}
  </AlertBanner>
{/if}
{#if flow.settingsNotice}
  <AlertBanner tone="neutral" title="열과 샘플을 다시 불러왔습니다">
    {flow.settingsNotice}
  </AlertBanner>
{/if}
{#if flow.syncMessage}
  <AlertBanner tone="warning" title="동기화하지 못했습니다">
    {flow.syncMessage}
  </AlertBanner>
{/if}

{#if flow.localLoading}
  {#if flow.showLocalSkeleton}
    <div class="skeleton options-skeleton" aria-hidden="true"></div>
  {:else}
    <p class="muted" role="status">로컬 데이터를 불러오는 중…</p>
  {/if}
{:else}
  {#if flow.localError}
    <AlertBanner tone="alert" title="로컬 데이터를 불러오지 못했습니다">
      {flow.localError}
      {#snippet action()}
        <Button variant="secondary" onclick={() => void flow.startLocalLoad()}>다시 시도</Button>
      {/snippet}
    </AlertBanner>
  {/if}

  {#if !flow.hasSyncedType && !flow.localLoading}
    <AlertBanner tone="warning" title="동기화된 노트 유형이 없습니다">
      임포트하려면 먼저 서버에 동기화된 노트 유형이 필요합니다. 로컬에서 만든 유형은 동기화한 뒤
      선택할 수 있습니다.
      {#snippet action()}
        <Button variant="secondary" loading={flow.syncing} onclick={() => void flow.synchronize()}>
          지금 동기화
        </Button>
      {/snippet}
    </AlertBanner>
  {:else if flow.selectedType && !flow.typeSynced}
    <AlertBanner tone="warning" title="동기화되지 않은 노트 유형">
      선택한 노트 유형이나 버전이 아직 서버에 동기화되지 않았습니다. 먼저 동기화한 뒤 임포트하세요.
      {#snippet action()}
        <Button variant="secondary" loading={flow.syncing} onclick={() => void flow.synchronize()}>
          지금 동기화
        </Button>
      {/snippet}
    </AlertBanner>
  {/if}
{/if}

<style>
  .options-skeleton {
    min-height: 320px;
  }

  .skeleton {
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }
</style>
