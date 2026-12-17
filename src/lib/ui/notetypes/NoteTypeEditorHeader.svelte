<script lang="ts">
  import { tick } from 'svelte';
  import type { NoteTypeRow } from '../../client/db/tables.js';
  import Icon from '../components/Icon.svelte';

  let {
    isNew,
    busy,
    readOnly,
    typeRow,
    editName = $bindable(''),
    editingTitle = $bindable(false),
    templatesTab,
    onGoBack,
    onSaveClick
  }: {
    isNew: boolean;
    busy: boolean;
    readOnly: boolean;
    typeRow: NoteTypeRow | null;
    editName: string;
    editingTitle: boolean;
    templatesTab: boolean;
    onGoBack: () => void;
    onSaveClick: () => void | Promise<void>;
  } = $props();

  let titleInput = $state<HTMLInputElement>();

  async function startTitleEdit(): Promise<void> {
    if (isNew || readOnly || !typeRow) return;
    if (!editName) editName = typeRow.name;
    editingTitle = true;
    await tick();
    titleInput?.focus();
    titleInput?.select();
  }

  function commitTitle(): void {
    editingTitle = false;
    titleInput = undefined;
  }

  function cancelTitle(): void {
    editName = typeRow?.name ?? '';
    editingTitle = false;
    titleInput = undefined;
  }

  function handleTitleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitTitle();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelTitle();
    }
  }
</script>

<header class="top-bar" class:templates-tab={templatesTab}>
  {#if isNew}
    <div class="top-left">
      <h1>새 노트 유형</h1>
    </div>
    <div class="header-actions">
      <button type="button" class="secondary cancel-btn" onclick={onGoBack} disabled={busy}>
        취소
      </button>
      <button type="button" class="primary save" onclick={onSaveClick} disabled={busy}>
        <Icon name="check" size={16} />
        {busy ? '저장 중…' : '유형 만들기'}
      </button>
    </div>
  {:else}
    <div class="top-left">
      <button type="button" class="back" onclick={onGoBack} aria-label="노트 유형 목록으로">
        <Icon name="back" size={18} />
        <span>노트 유형</span>
      </button>
      <span class="header-divider" aria-hidden="true"></span>
      <div class="title-wrap">
        {#if editingTitle}
          <input
            bind:this={titleInput}
            class="title-input"
            aria-label="유형 이름"
            value={editName}
            maxlength={80}
            oninput={(event) => (editName = event.currentTarget.value)}
            onkeydown={handleTitleKeydown}
            onblur={commitTitle}
          />
        {:else}
          <h1>{editName || typeRow?.name || '노트 유형'}</h1>
          <span class="mobile-template-label" aria-hidden="true">템플릿</span>
          {#if !readOnly && typeRow}
            <button
              type="button"
              class="title-pencil"
              aria-label="유형 이름 변경"
              onclick={() => void startTitleEdit()}
            >
              <Icon name="pencil" size={16} />
            </button>
          {/if}
        {/if}
      </div>
    </div>
    {#if !readOnly}
      <div class="header-actions">
        <button type="button" class="secondary cancel-btn" onclick={onGoBack} disabled={busy}>
          취소
        </button>
        <button
          type="button"
          class="primary save"
          onclick={onSaveClick}
          disabled={busy}
          aria-label="변경 사항 저장"
        >
          <Icon name="check" size={16} />
          {#if busy}
            저장 중…
          {:else}
            <span class="save-label-full">변경 사항 저장</span>
            <span class="save-label-short">저장</span>
          {/if}
        </button>
      </div>
    {/if}
  {/if}
</header>

<style>
  .top-bar {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .top-left {
    display: flex;
    align-items: flex-start;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .back {
    min-height: 36px;
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .primary,
  .secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid transparent;
    border-radius: var(--dims-button-radius);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    white-space: nowrap;
  }

  .primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .secondary {
    background: var(--dims-paper);
    border-color: var(--dims-border);
    color: var(--dims-ink);
  }

  .secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .primary:disabled,
  .secondary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .mobile-template-label,
  .save-label-short {
    display: none;
  }

  .top-bar {
    align-items: center;
    flex-wrap: nowrap;
    padding-bottom: var(--dims-space-2);
    border-bottom: 1px solid var(--dims-line);
  }

  .top-left {
    align-items: center;
    gap: var(--dims-space-2);
    flex: 1;
    min-width: 0;
  }

  .back {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: var(--dims-button-h);
    padding: 0 0.375rem;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    white-space: nowrap;
  }

  .back:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .header-divider {
    width: 1px;
    height: 24px;
    background: var(--dims-line);
    flex: 0 0 auto;
  }

  .title-wrap {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .title-wrap h1 {
    font-size: var(--dims-text-26);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title-input {
    width: min(260px, 100%);
    min-height: var(--dims-button-h);
    padding: 0 0.5rem;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-lg);
    font-weight: 700;
  }

  .title-pencil {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    flex: 0 0 auto;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
  }

  .title-pencil:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
  }

  @media (max-width: 767px) {
    .top-bar {
      min-height: 56px;
      padding: env(safe-area-inset-top) 0 0;
      margin: 0 calc(var(--dims-space-2) * -1);
      padding-left: var(--dims-space-2);
      padding-right: var(--dims-space-2);
      background: var(--dims-canvas);
    }

    .top-left {
      gap: 0.25rem;
    }

    .header-divider,
    .cancel-btn {
      display: none;
    }

    .back {
      min-width: 44px;
      padding: 0 0.25rem;
      justify-content: flex-start;
    }

    .back span {
      display: none;
    }

    .back::after {
      content: '목록';
      font-size: var(--dims-text-sm);
    }

    .title-wrap h1 {
      font-size: var(--dims-text-16);
      font-weight: var(--dims-font-weight-bold);
    }

    .title-pencil {
      width: 32px;
      height: 32px;
    }

    .save {
      min-height: var(--dims-field-h);
    }

    .save-label-full {
      display: none;
    }

    .save-label-short {
      display: inline;
    }

    .top-bar.templates-tab .title-wrap h1,
    .top-bar.templates-tab .title-pencil {
      display: none;
    }

    .top-bar.templates-tab .mobile-template-label {
      display: inline;
      font-size: var(--dims-text-16);
      font-weight: var(--dims-font-weight-bold);
    }

    .top-bar.templates-tab .back::after {
      content: '취소';
    }
  }

  :global(html[data-device='phone']) .top-bar {
    min-height: 56px;
    padding: env(safe-area-inset-top) 0 0;
    margin: 0 calc(var(--dims-space-2) * -1);
    padding-left: var(--dims-space-2);
    padding-right: var(--dims-space-2);
    background: var(--dims-canvas);
  }

  :global(html[data-device='phone']) .top-left {
    gap: 0.25rem;
  }

  :global(html[data-device='phone']) .header-divider,
  :global(html[data-device='phone']) .cancel-btn {
    display: none;
  }

  :global(html[data-device='phone']) .back {
    min-width: 44px;
    padding: 0 0.25rem;
    justify-content: flex-start;
  }

  :global(html[data-device='phone']) .back span {
    display: none;
  }

  :global(html[data-device='phone']) .back::after {
    content: '목록';
    font-size: var(--dims-text-sm);
  }

  :global(html[data-device='phone']) .title-wrap h1 {
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
  }

  :global(html[data-device='phone']) .title-pencil {
    width: 32px;
    height: 32px;
  }

  :global(html[data-device='phone']) .save {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .save-label-full {
    display: none;
  }

  :global(html[data-device='phone']) .save-label-short {
    display: inline;
  }

  :global(html[data-device='phone']) .top-bar.templates-tab .title-wrap h1,
  :global(html[data-device='phone']) .top-bar.templates-tab .title-pencil {
    display: none;
  }

  :global(html[data-device='phone']) .top-bar.templates-tab .mobile-template-label {
    display: inline;
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
  }

  :global(html[data-device='phone']) .top-bar.templates-tab .back::after {
    content: '취소';
  }
</style>
