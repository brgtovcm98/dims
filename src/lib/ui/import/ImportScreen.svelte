<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Button from '../components/Button.svelte';
  import Icon from '../components/Icon.svelte';
  import { createHttpImportApi, type ImportApi } from './contract.js';
  import { ImportFlowState, type SyncRequester } from './flow.svelte.js';
  import { IMPORT_STEPS } from './model.js';
  import ImportFileStep from './ImportFileStep.svelte';
  import ImportPreviewStep from './ImportPreviewStep.svelte';
  import ImportResultStep from './ImportResultStep.svelte';
  import ImportSettingsStep from './ImportSettingsStep.svelte';

  let {
    api = createHttpImportApi(),
    openNotes,
    requestSync,
    navigateToNotes,
    notify
  }: {
    api?: ImportApi;
    openNotes?: () => Promise<void>;
    requestSync?: SyncRequester;
    navigateToNotes?: () => Promise<void>;
    notify?: (message: string) => void;
  } = $props();

  const flow = untrack(
    () =>
      new ImportFlowState({
        api,
        openNotes,
        requestSync,
        navigateToNotes: navigateToNotes ?? (() => goto(resolve('/(local)/notes'))),
        notify
      })
  );

  onMount(() => flow.start());
</script>

<svelte:head>
  <title>임포트 · Dims</title>
</svelte:head>

<div class="import-screen">
  <header class="head">
    <div class="title-row">
      <h1>임포트</h1>
      <span class="online-chip">온라인 전용</span>
    </div>
    {#if flow.job && flow.step !== 'file'}
      <div class="head-file">
        <span class="file-chip">
          <span class="file-chip-name">{flow.job.filename}</span>
          <span class="file-chip-meta">· {flow.rowCount}행 · UTF-8</span>
        </span>
        {#if flow.step === 'settings'}
          <Button variant="secondary" onclick={() => flow.backToFile()}>다른 파일 선택</Button>
        {/if}
      </div>
    {/if}
  </header>

  <ol class="steps" aria-label="임포트 단계">
    {#each IMPORT_STEPS as item, index (item.id)}
      {@const done = index < flow.stepIndex}
      <li
        class:active={flow.step === item.id}
        class:done
        aria-current={flow.step === item.id ? 'step' : undefined}
      >
        <span class="step-marker" class:active={flow.step === item.id} class:done>
          {#if done}
            <Icon name="check" size={14} />
          {:else}
            {index + 1}
          {/if}
        </span>
        <span class="step-label">{item.label}</span>
      </li>
    {/each}
  </ol>

  {#if flow.step === 'file'}
    <ImportFileStep {flow} />
  {:else if flow.step === 'settings'}
    <ImportSettingsStep {flow} />
  {:else if flow.step === 'preview'}
    <ImportPreviewStep {flow} />
  {:else if flow.step === 'result'}
    <ImportResultStep {flow} />
  {/if}
</div>

<style>
  .import-screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-3);
    width: 100%;
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
    min-width: 0;
    margin: 0 auto;
    padding: 42px var(--dims-page-pad-x) var(--dims-space-4);
    color: var(--dims-ink);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
  }

  .online-chip {
    display: none;
    align-items: center;
    min-height: 24px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: 999px;
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .head-file {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .file-chip {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    min-width: 0;
  }

  .file-chip-name {
    color: var(--dims-ink);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .steps {
    list-style: none;
    margin: 0;
    padding: 18px 28px;
    display: flex;
    align-items: center;
    gap: 0;
    min-width: 0;
    border-radius: var(--dims-radius-card);
    background: var(--dims-soft);
  }

  .steps li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .steps li:not(:last-child) {
    flex: 1 1 auto;
  }

  .steps li.active {
    color: var(--dims-ink);
  }

  .steps li.done {
    color: var(--dims-ink);
  }

  .steps li:not(:last-child)::after {
    content: '';
    flex: 1 1 40px;
    min-width: 16px;
    height: 1px;
    margin: 0 var(--dims-space-2);
    background: var(--dims-border);
  }

  .step-marker {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: 0 0 auto;
    border-radius: 999px;
    background: var(--dims-active);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .step-marker.active {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .step-marker.done {
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .step-label {
    white-space: nowrap;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .import-screen {
      padding: 32px var(--dims-space-3) var(--dims-space-4);
    }
  }

  @media (max-width: 767px) {
    .import-screen {
      padding: var(--dims-space-2);
      padding-bottom: calc(84px + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }

    .online-chip {
      display: inline-flex;
    }

    .head {
      align-items: center;
    }

    .head-file {
      width: 100%;
      justify-content: flex-start;
    }

    .steps {
      padding: 5px;
      gap: 2px;
      border: 1px solid var(--dims-line);
      background: var(--dims-paper);
    }

    .steps li,
    .steps li:not(:last-child) {
      flex: 1 1 0;
      justify-content: center;
      gap: 4px;
      padding: 4px 2px;
      border-radius: 999px;
      font-size: var(--dims-text-xs);
      white-space: nowrap;
    }

    .steps li.active {
      background: var(--dims-soft);
    }

    .steps li:not(:last-child)::after {
      display: none;
    }

    .step-marker {
      width: 18px;
      height: 18px;
      font-size: 10px;
    }

    .step-label {
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  :global(html[data-device='phone']) .import-screen {
    padding: var(--dims-space-2);
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .online-chip {
    display: inline-flex;
  }

  :global(html[data-device='phone']) .head {
    align-items: center;
  }

  :global(html[data-device='phone']) .head-file {
    width: 100%;
    justify-content: flex-start;
  }

  :global(html[data-device='phone']) .steps {
    padding: 5px;
    gap: 2px;
    border: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  :global(html[data-device='phone']) .steps li,
  :global(html[data-device='phone']) .steps li:not(:last-child) {
    flex: 1 1 0;
    justify-content: center;
    gap: 4px;
    padding: 4px 2px;
    border-radius: 999px;
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .steps li.active {
    background: var(--dims-soft);
  }

  :global(html[data-device='phone']) .steps li:not(:last-child)::after {
    display: none;
  }

  :global(html[data-device='phone']) .step-marker {
    width: 18px;
    height: 18px;
    font-size: 10px;
  }

  :global(html[data-device='phone']) .step-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
