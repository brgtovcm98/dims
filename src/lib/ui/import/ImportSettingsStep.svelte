<script lang="ts">
  import Button from '../components/Button.svelte';
  import ImportMappingSection from './ImportMappingSection.svelte';
  import ImportSettingsForm from './ImportSettingsForm.svelte';
  import ImportSettingsNotices from './ImportSettingsNotices.svelte';
  import type { ImportFlowState } from './flow.svelte.js';

  let { flow }: { flow: ImportFlowState } = $props();
</script>

<div class="stack">
  <ImportSettingsNotices {flow} />
  {#if !flow.localLoading}
    <ImportSettingsForm {flow} />
    <ImportMappingSection {flow} />
    {#if flow.refreshing}
      <p class="muted small" role="status">구분자와 헤더 설정을 다시 적용하는 중…</p>
    {/if}

    <div class="step-footer">
      <Button variant="secondary" onclick={() => flow.backToFile()}>이전</Button>
      <Button
        variant="primary"
        loading={flow.previewing}
        disabled={!flow.canRequestPreview}
        onclick={() => void flow.requestPreview()}
      >
        미리보기
      </Button>
    </div>
  {/if}
</div>

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .step-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding-top: var(--dims-space-1);
    min-width: 0;
  }

  @media (max-width: 767px) {
    .step-footer {
      flex-wrap: nowrap;
    }

    .step-footer :global(.btn) {
      flex: 1 1 0;
    }
  }

  :global(html[data-device='phone']) .step-footer {
    flex-wrap: nowrap;
  }

  :global(html[data-device='phone']) .step-footer :global(.btn) {
    flex: 1 1 0;
  }
</style>
