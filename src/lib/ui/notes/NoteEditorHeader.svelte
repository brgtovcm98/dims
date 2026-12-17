<script lang="ts">
  import { resolve } from '$app/paths';
  import Icon from '../components/Icon.svelte';

  let {
    mode,
    sheet,
    noteId,
    dirty,
    saving,
    saveLabel,
    mobileTab,
    onRequestClose,
    onSave,
    onFullscreenClick,
    onTabChange
  }: {
    mode: 'page' | 'panel' | 'study';
    sheet: boolean;
    noteId: string | null;
    dirty: boolean;
    saving: boolean;
    saveLabel: string;
    mobileTab: 'edit' | 'preview';
    onRequestClose: () => void;
    onSave: () => void | Promise<void>;
    onFullscreenClick: (event: MouseEvent) => void;
    onTabChange: (tab: 'edit' | 'preview') => void;
  } = $props();
</script>

<header
  class="editor-header"
  class:study={mode === 'study'}
  class:panel={mode === 'panel'}
  class:page={mode === 'page'}
  class:sheet={mode === 'study' && sheet}
>
  {#if mode === 'study'}
    {#if sheet}
      <div class="study-sheet-head">
        <button type="button" class="study-head-cancel" onclick={onRequestClose} disabled={saving}>
          취소
        </button>
        <h1 id="study-editor-title">노트 편집</h1>
        <button
          type="button"
          class="btn primary study-head-save"
          onclick={onSave}
          disabled={saving}
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>
    {:else}
      <div class="study-head-row">
        <div class="study-title-group">
          <h1 id="study-editor-title">노트 편집</h1>
          <span class="study-shortcut-chip">단축키 E</span>
        </div>
        <div class="study-tabs" role="tablist" aria-label="편집/미리보기 전환">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'edit'}
            class:active={mobileTab === 'edit'}
            onclick={() => onTabChange('edit')}
          >
            편집
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'preview'}
            class:active={mobileTab === 'preview'}
            onclick={() => onTabChange('preview')}
          >
            미리보기
          </button>
        </div>
        <button
          type="button"
          class="icon-close"
          aria-label="편집 닫기"
          title="닫기"
          onclick={onRequestClose}
        >
          <Icon name="close" />
        </button>
      </div>
    {/if}
  {:else if mode === 'panel'}
    <div class="panel-head-row">
      <div class="title-group">
        <div class="title-row">
          <h1>노트 편집</h1>
          {#if dirty}
            <span class="dirty">저장되지 않은 변경</span>
          {/if}
        </div>
      </div>
      <div class="panel-tabs" role="tablist" aria-label="편집/미리보기 전환">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'edit'}
          class:active={mobileTab === 'edit'}
          onclick={() => onTabChange('edit')}
        >
          편집
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'preview'}
          class:active={mobileTab === 'preview'}
          onclick={() => onTabChange('preview')}
        >
          미리보기
        </button>
      </div>
      <div class="panel-head-actions">
        {#if noteId}
          <a
            class="fullscreen-link"
            href={resolve('/(local)/notes/[id]', { id: noteId })}
            onclick={onFullscreenClick}
          >
            <Icon name="external" />
            전체 화면
          </a>
        {/if}
        <button
          type="button"
          class="icon-close"
          aria-label="편집 닫기"
          title="닫기"
          onclick={onRequestClose}
        >
          <Icon name="close" />
        </button>
      </div>
    </div>
  {:else}
    <div class="title-group">
      <div class="title-row">
        <h1>{noteId ? '노트 편집' : '노트 추가'}</h1>
        {#if dirty}
          <span class="dirty">저장되지 않은 변경</span>
        {/if}
      </div>
    </div>
    <div class="header-actions desktop-actions">
      <button type="button" class="btn secondary" onclick={onRequestClose}>취소</button>
      <button type="button" class="btn primary save-btn" onclick={onSave} disabled={saving}>
        {#if saving}
          <span class="spinner" aria-hidden="true"></span>
        {:else}
          <Icon name="check" />
        {/if}
        {saving ? '저장 중…' : saveLabel}
      </button>
    </div>
    <div class="header-actions mobile-actions">
      <button type="button" class="btn primary save-btn" onclick={onSave} disabled={saving}>
        {saving ? '저장 중…' : '저장'}
      </button>
    </div>
  {/if}
</header>

<style>
  .panel-head-row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-width: 0;
    flex-wrap: wrap;
  }

  .panel-head-row .title-group {
    flex: 0 1 auto;
  }

  .panel-tabs {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .panel-tabs button {
    min-height: 31px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .panel-tabs button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .panel-head-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    margin-left: auto;
    flex: 0 0 auto;
  }

  .fullscreen-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 38px;
    padding: 0 var(--dims-space-1);
    border-radius: var(--dims-radius);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }

  .fullscreen-link:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .icon-close {
    display: grid;
    place-items: center;
    width: 38px;
    height: 40px;
    border: 0;
    border-radius: var(--dims-radius);
    background: transparent;
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .icon-close:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .editor-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding-bottom: var(--dims-space-3);
    border-bottom: 1px solid var(--dims-line);
    min-width: 0;
  }

  .title-group {
    min-width: 0;
  }

  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--dims-space-1);
  }

  h1 {
    margin: 0;
    font-size: var(--dims-text-26);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
  }

  .editor-header.panel h1 {
    font-size: var(--dims-text-26);
  }

  .dirty {
    color: var(--dims-learning);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
  }

  .mobile-actions {
    display: none;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border: 1px solid transparent;
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .btn.secondary {
    border-color: var(--dims-border);
  }

  .btn.secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .btn.primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .btn.primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .btn:disabled,
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 700ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 767px) {
    .editor-header.page {
      padding-bottom: var(--dims-space-2);
      align-items: center;
    }

    .editor-header.page h1 {
      font-size: var(--dims-text-22);
      line-height: var(--dims-leading-snug);
    }

    .desktop-actions {
      display: none;
    }

    .mobile-actions {
      display: flex;
    }

    .mobile-actions .btn {
      min-height: var(--dims-field-compact-h);
      padding: 0 12px;
      border-radius: var(--dims-radius);
    }
  }

  :global(html[data-device='phone']) .editor-header.page {
    padding-bottom: var(--dims-space-2);
    align-items: center;
  }

  :global(html[data-device='phone']) .editor-header.page h1 {
    font-size: var(--dims-text-22);
    line-height: var(--dims-leading-snug);
  }

  :global(html[data-device='phone']) .desktop-actions {
    display: none;
  }

  :global(html[data-device='phone']) .mobile-actions {
    display: flex;
  }

  :global(html[data-device='phone']) .mobile-actions .btn {
    min-height: var(--dims-field-compact-h);
    padding: 0 12px;
    border-radius: var(--dims-radius);
  }

  .editor-header.study {
    padding: 0;
    border-bottom: 0;
    align-items: center;
  }

  .study-head-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-width: 0;
  }

  .study-title-group {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 1 1 auto;
    min-width: 0;
  }

  .editor-header.study h1 {
    margin: 0;
    font-size: var(--dims-text-lg);
    line-height: 1.3;
    font-weight: 700;
    white-space: nowrap;
  }

  .study-shortcut-chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .study-tabs {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    flex: 0 0 auto;
  }

  .study-tabs button {
    min-height: 31px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .study-tabs button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .editor-header.study.sheet {
    position: sticky;
    top: 0;
    z-index: 3;
    padding: calc(10px + env(safe-area-inset-top)) var(--dims-space-2) 10px;
    border-bottom: 1px solid var(--dims-line);
    background: var(--dims-paper);
  }

  .study-sheet-head {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
  }

  .study-sheet-head h1 {
    margin: 0;
    font-size: var(--dims-text-md);
    font-weight: 700;
    text-align: center;
  }

  .study-head-cancel {
    justify-self: start;
    min-height: 36px;
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .study-head-cancel:disabled {
    opacity: 0.5;
  }

  .study-head-save {
    justify-self: end;
    min-height: 36px;
    padding: 0 var(--dims-space-2);
    font-size: var(--dims-text-sm);
  }
</style>
