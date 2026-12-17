<script lang="ts">
  import type { NoteTypeDefinition, NoteTypeTemplate } from '../../shared/types.js';
  import Button from '../components/Button.svelte';
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import Select from '../components/Select.svelte';

  let {
    definition,
    readonly,
    activeTemplate,
    activeTemplateId,
    selectedIndex,
    modeChangeAvailable,
    hasModeChange,
    onSelectTemplate,
    onAddTemplate,
    onDuplicateTemplate,
    onDeleteTemplate,
    onMoveTemplate,
    onRenameTemplate,
    onRequestMode,
    onMenuClose
  }: {
    definition: NoteTypeDefinition;
    readonly: boolean;
    activeTemplate: NoteTypeTemplate | null;
    activeTemplateId: string;
    selectedIndex: number;
    modeChangeAvailable: boolean;
    hasModeChange: boolean;
    onSelectTemplate: (event: Event) => void;
    onAddTemplate: () => void;
    onDuplicateTemplate: () => void;
    onDeleteTemplate: () => void;
    onMoveTemplate: (id: string, delta: -1 | 1) => void;
    onRenameTemplate: (event: Event) => void;
    onRequestMode: (mode: 'blocks' | 'html') => void;
    onMenuClose: (event: Event) => void;
  } = $props();
</script>

<div class="template-toolbar">
  <label class="template-select">
    <span class="visually-hidden">템플릿 선택</span>
    <Select
      size="standard"
      aria-label="템플릿 선택"
      value={activeTemplateId}
      disabled={readonly || definition.templates.length === 0}
      onchange={onSelectTemplate}
    >
      {#if definition.templates.length === 0}
        <option value="">템플릿 없음</option>
      {:else}
        {#each definition.templates as template (template.id)}
          <option value={template.id}>{template.name || '이름 없음'}</option>
        {/each}
      {/if}
    </Select>
  </label>

  <Button variant="secondary" disabled={readonly} onclick={onAddTemplate}>+ 템플릿 추가</Button>

  {#if activeTemplate}
    <details class="template-menu">
      <summary aria-label="템플릿 메뉴" class:disabled={readonly}>
        <Icon name="more" size={18} />
      </summary>
      <div class="menu-pop template-pop">
        <MenuPanel role="menu">
          <label class="menu-name-field">
            <span>방향 이름</span>
            <input
              type="text"
              value={activeTemplate.name}
              disabled={readonly}
              aria-label="방향 이름"
              oninput={onRenameTemplate}
            />
          </label>
          <MenuItem
            role="menuitem"
            disabled={readonly}
            onclick={(event) => {
              onMenuClose(event);
              onDuplicateTemplate();
            }}
          >
            <Icon name="copy" size={15} /> 복제
          </MenuItem>
          <MenuItem
            role="menuitem"
            disabled={readonly || selectedIndex === 0}
            onclick={(event) => {
              onMenuClose(event);
              onMoveTemplate(activeTemplate.id, -1);
            }}
          >
            ↑ 위로 이동
          </MenuItem>
          <MenuItem
            role="menuitem"
            disabled={readonly || selectedIndex === definition.templates.length - 1}
            onclick={(event) => {
              onMenuClose(event);
              onMoveTemplate(activeTemplate.id, 1);
            }}
          >
            ↓ 아래로 이동
          </MenuItem>
          <MenuItem
            role="menuitem"
            danger
            disabled={readonly || definition.templates.length <= 1}
            onclick={(event) => {
              onMenuClose(event);
              onDeleteTemplate();
            }}
          >
            <Icon name="trash" size={15} /> 삭제
          </MenuItem>
        </MenuPanel>
      </div>
    </details>
  {/if}

  {#if activeTemplate}
    <div class="mode-switch" role="group" aria-label="템플릿 방식">
      <button
        type="button"
        class:active={activeTemplate.mode === 'blocks'}
        aria-pressed={activeTemplate.mode === 'blocks'}
        disabled={!modeChangeAvailable || activeTemplate.mode === 'blocks'}
        onclick={() => onRequestMode('blocks')}
      >
        블록
      </button>
      <button
        type="button"
        class:active={activeTemplate.mode === 'html'}
        aria-pressed={activeTemplate.mode === 'html'}
        disabled={!modeChangeAvailable || activeTemplate.mode === 'html'}
        onclick={() => onRequestMode('html')}
      >
        HTML/CSS
        {#if !hasModeChange}<span class="soon">다음 단계</span>{/if}
      </button>
    </div>
  {/if}

  <p class="toolbar-hint muted small">
    {#if activeTemplate?.mode === 'html'}
      필드를 누르면 커서 위치에 {'{{필드}}'} 삽입
    {:else}
      필드 버튼으로 앞면·뒷면에 추가하고 블록 ⋯ 메뉴에서 순서와 스타일을 바꿉니다.
    {/if}
  </p>
</div>

<style>
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .template-toolbar {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
    min-width: 0;
  }

  .template-select {
    position: relative;
    flex: 0 1 230px;
    min-width: 170px;
    display: flex;
    align-items: center;
  }

  .template-menu {
    position: relative;
    flex: 0 0 auto;
  }

  .template-menu > summary {
    display: grid;
    place-items: center;
    list-style: none;
    cursor: pointer;
    color: var(--dims-ink-muted);
  }

  .template-menu > summary::-webkit-details-marker {
    display: none;
  }

  .template-menu > summary {
    width: 36px;
    height: 40px;
    border-radius: var(--dims-radius-sm);
  }

  .template-menu > summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .template-menu > summary.disabled {
    opacity: 0.5;
  }

  .mode-switch {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .mode-switch button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 30px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .mode-switch button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .mode-switch button:disabled:not(.active) {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .mode-switch button.active:disabled {
    opacity: 1;
    cursor: default;
  }

  .soon {
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--dims-active);
    font-size: 10px;
    font-weight: 500;
  }

  .toolbar-hint {
    flex: 1 1 180px;
    margin: 0;
    text-align: right;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .menu-pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 20;
    min-width: 194px;
  }

  .template-pop {
    left: 0;
    right: auto;
    min-width: 220px;
  }

  .menu-name-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px 4px 6px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .menu-name-field input {
    min-height: 34px;
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  @media (max-width: 1023px) {
    .toolbar-hint {
      flex-basis: 100%;
      text-align: left;
    }
  }

  @media (max-width: 767px) {
    .template-toolbar {
      gap: 6px;
    }

    .template-select {
      flex: 1 1 100%;
    }

    .template-toolbar :global(.btn) {
      flex: 1 1 auto;
    }

    .mode-switch {
      flex: 1 1 100%;
    }

    .mode-switch button {
      flex: 1;
      justify-content: center;
      min-height: 34px;
    }

    .toolbar-hint {
      display: none;
    }
  }

  :global(html[data-device='phone']) .template-toolbar {
    gap: 6px;
  }

  :global(html[data-device='phone']) .template-select {
    flex: 1 1 100%;
  }

  :global(html[data-device='phone']) .template-toolbar :global(.btn) {
    flex: 1 1 auto;
  }

  :global(html[data-device='phone']) .mode-switch {
    flex: 1 1 100%;
  }

  :global(html[data-device='phone']) .mode-switch button {
    flex: 1;
    justify-content: center;
    min-height: 34px;
  }

  :global(html[data-device='phone']) .toolbar-hint {
    display: none;
  }
</style>
