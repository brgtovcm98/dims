<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import { app } from '../state/app.svelte.js';
  import type { BlockStyle, NoteTypeDefinition, NoteTypeTemplateHtml } from '#lib/shared/types.js';
  import BlockTemplateToolbar from './BlockTemplateToolbar.svelte';
  import BlockTemplatePalette from './BlockTemplatePalette.svelte';
  import BlockTemplatePreview from './BlockTemplatePreview.svelte';
  import { blockAvailabilityMessage, blockMenuKey, blockStyleLabel } from './block-editor.js';
  import {
    BLOCK_STYLES,
    addBlock,
    addBlockTemplate,
    blockTemplateAvailability,
    defaultSampleValues,
    deleteTemplate,
    duplicateTemplate,
    fieldName,
    moveBlock,
    moveBlockByStep,
    moveTemplate,
    removeBlock,
    renameTemplate,
    renderTemplatePreview,
    setBlockStyle,
    type TemplateFace
  } from './block-templates.js';

  let {
    definition,
    templateId,
    readonly = false,
    sampleValues,
    onChange,
    onSelectTemplate,
    onModeChange,
    htmlEditor
  }: {
    /** Current draft definition (fields, templates, sort field). */
    definition: NoteTypeDefinition;
    /** Controlled selected template id; omit to let the component manage it. */
    templateId?: string;
    /** Built-in note types are read-only until duplicated (H P09). */
    readonly?: boolean;
    /** Optional example values keyed by field id; missing keys use defaults. */
    sampleValues?: Record<string, string>;
    /** Called with a new immutable definition after every edit. */
    onChange?: (definition: NoteTypeDefinition) => void;
    /** Called when the active direction changes (select/add/duplicate/delete). */
    onSelectTemplate?: (templateId: string) => void;
    /** Called when the user requests a blocks <-> HTML/CSS mode switch. */
    onModeChange?: (templateId: string, mode: 'blocks' | 'html') => void;
    /** Renders the HTML/CSS editor for the active html template. */
    htmlEditor?: Snippet<[NoteTypeTemplateHtml]>;
  } = $props();

  const FACES: readonly TemplateFace[] = ['front', 'back'];

  let internalSelection = $state<string | null>(null);
  let mobileView = $state<'edit' | 'preview'>('edit');
  let previewFace = $state<TemplateFace>('front');
  let openStyleKey = $state<string | null>(null);
  let liveMessage = $state('');
  let rootElement = $state<HTMLElement>();

  const selectedId = $derived(templateId ?? internalSelection ?? definition.templates[0]?.id ?? '');
  const activeTemplate = $derived(
    definition.templates.find((template) => template.id === selectedId) ??
      definition.templates[0] ??
      null
  );
  const activeTemplateId = $derived(activeTemplate?.id ?? '');
  const selectedIndex = $derived(
    Math.max(
      0,
      definition.templates.findIndex((template) => template.id === activeTemplateId)
    )
  );
  const samples = $derived(
    sampleValues
      ? { ...defaultSampleValues(definition), ...sampleValues }
      : defaultSampleValues(definition)
  );
  const preview = $derived(
    activeTemplate ? renderTemplatePreview(definition, activeTemplate.id, samples) : null
  );
  const availability = $derived(
    activeTemplate?.mode === 'blocks'
      ? blockTemplateAvailability(definition, activeTemplate.id, samples)
      : null
  );
  const activeHtmlTemplate = $derived(activeTemplate?.mode === 'html' ? activeTemplate : null);
  const modeChangeAvailable = $derived(!readonly && Boolean(onModeChange));
  const availabilityMessage = $derived(blockAvailabilityMessage(availability, definition));

  function emit(next: NoteTypeDefinition): void {
    if (readonly) return;
    onChange?.(next);
  }

  function selectTemplate(id: string): void {
    internalSelection = id;
    previewFace = 'front';
    openStyleKey = null;
    onSelectTemplate?.(id);
  }

  function handleTemplateSelect(event: Event): void {
    if (readonly) return;
    const id = (event.currentTarget as HTMLSelectElement).value;
    if (!id) return;
    selectTemplate(id);
  }

  function placedOn(face: TemplateFace, fieldId: string): boolean {
    if (activeTemplate?.mode !== 'blocks') return false;
    return activeTemplate[face].some((block) => block.field_id === fieldId);
  }

  function addField(fieldId: string, face: TemplateFace, index?: number): void {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    if (placedOn(face, fieldId)) return;
    emit(addBlock(definition, activeTemplate.id, face, fieldId, { index }));
  }

  function removeField(face: TemplateFace, fieldId: string): void {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    emit(removeBlock(definition, activeTemplate.id, face, fieldId));
  }

  function changeStyle(face: TemplateFace, fieldId: string, style: BlockStyle): void {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    emit(setBlockStyle(definition, activeTemplate.id, face, fieldId, style));
  }

  function announceMove(face: TemplateFace, position: number): void {
    liveMessage = `${face === 'front' ? '앞면' : '뒷면'} ${position}번째로 이동`;
  }

  async function focusMovedBlock(fieldId: string, face: TemplateFace): Promise<void> {
    await tick();
    if (!rootElement) return;
    const summaries = Array.from(
      rootElement.querySelectorAll<HTMLElement>('summary[data-block-menu-field]')
    );
    const summary = summaries.find(
      (element) => element.dataset.blockMenuField === fieldId && element.dataset.blockFace === face
    );
    if (summary && !summary.hasAttribute('aria-disabled')) summary.focus();
    else
      rootElement
        .querySelector<HTMLElement>(`[data-block-row="${fieldId}"][data-block-face="${face}"]`)
        ?.focus();
  }

  async function moveBlockRow(face: TemplateFace, fieldId: string, delta: -1 | 1): Promise<void> {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    const currentIndex = activeTemplate[face].findIndex((block) => block.field_id === fieldId);
    const targetIndex = currentIndex + delta;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= activeTemplate[face].length) return;
    emit(moveBlockByStep(definition, activeTemplate.id, face, fieldId, delta));
    announceMove(face, targetIndex + 1);
    await focusMovedBlock(fieldId, face);
  }

  async function moveBlockToOtherFace(face: TemplateFace, fieldId: string): Promise<void> {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    const targetFace: TemplateFace = face === 'front' ? 'back' : 'front';
    if (placedOn(targetFace, fieldId)) return;
    const targetIndex = activeTemplate[targetFace].length;
    emit(moveBlock(definition, activeTemplate.id, face, fieldId, targetFace, targetIndex));
    announceMove(targetFace, targetIndex + 1);
    await focusMovedBlock(fieldId, targetFace);
  }

  function requestMode(mode: 'blocks' | 'html'): void {
    if (readonly || !activeTemplate || !onModeChange || activeTemplate.mode === mode) return;
    onModeChange(activeTemplate.id, mode);
  }

  function handleAddTemplate(): void {
    if (readonly) return;
    const result = addBlockTemplate(definition);
    emit(result.definition);
    selectTemplate(result.templateId);
    mobileView = 'edit';
    previewFace = 'front';
  }

  function handleDuplicateTemplate(): void {
    if (readonly || !activeTemplate) return;
    const result = duplicateTemplate(definition, activeTemplate.id);
    emit(result.definition);
    selectTemplate(result.templateId);
  }

  function handleDeleteTemplate(): void {
    if (readonly || !activeTemplate || definition.templates.length <= 1) return;
    const result = deleteTemplate(definition, activeTemplate.id);
    emit(result.definition);
    selectTemplate(result.templateId);
  }

  function handleMoveTemplate(id: string, delta: -1 | 1): void {
    if (readonly) return;
    const result = moveTemplate(definition, id, delta);
    emit(result.definition);
  }

  function handleRenameTemplate(event: Event): void {
    if (readonly || !activeTemplate) return;
    const result = renameTemplate(
      definition,
      activeTemplate.id,
      (event.currentTarget as HTMLInputElement).value
    );
    emit(result.definition);
  }

  function closeMenu(event: Event): void {
    (event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open');
    openStyleKey = null;
  }

  function openStyleChooser(event: Event, key: string): void {
    event.preventDefault();
    event.stopPropagation();
    openStyleKey = key;
  }
</script>

<section class="block-template-editor" aria-label="블록 템플릿 편집" bind:this={rootElement}>
  <p class="visually-hidden" aria-live="polite" role="status">{liveMessage}</p>

  {#if readonly}
    <p class="readonly-note" role="note">기본 유형은 복제 후 편집할 수 있습니다.</p>
  {/if}

  <BlockTemplateToolbar
    {definition}
    {readonly}
    {activeTemplate}
    {activeTemplateId}
    {selectedIndex}
    {modeChangeAvailable}
    hasModeChange={Boolean(onModeChange)}
    onSelectTemplate={handleTemplateSelect}
    onAddTemplate={handleAddTemplate}
    onDuplicateTemplate={handleDuplicateTemplate}
    onDeleteTemplate={handleDeleteTemplate}
    onMoveTemplate={handleMoveTemplate}
    onRenameTemplate={handleRenameTemplate}
    onRequestMode={requestMode}
    onMenuClose={closeMenu}
  />

  {#if !activeTemplate}
    <p class="plain-note muted small">템플릿이 없습니다. [+ 템플릿 추가]로 새 템플릿을 만드세요.</p>
  {:else if activeHtmlTemplate && htmlEditor}
    {@render htmlEditor(activeHtmlTemplate)}
  {:else if activeTemplate.mode === 'blocks'}
    <div class="mobile-toggle" role="group" aria-label="편집 또는 미리보기">
      <button
        type="button"
        class="toggle-btn"
        class:active={mobileView === 'edit'}
        aria-pressed={mobileView === 'edit'}
        onclick={() => (mobileView = 'edit')}
      >
        편집
      </button>
      <button
        type="button"
        class="toggle-btn"
        class:active={mobileView === 'preview'}
        aria-pressed={mobileView === 'preview'}
        onclick={() => (mobileView = 'preview')}
      >
        미리보기
      </button>
    </div>

    <div class="blocks-layout">
      <BlockTemplatePalette
        {definition}
        {readonly}
        mobileHidden={mobileView !== 'edit'}
        {placedOn}
        onAddField={addField}
      />

      <section
        class="editor-pane"
        class:mobile-hidden={mobileView !== 'edit'}
        aria-label="템플릿 편집"
      >
        <div class="faces-edit">
          {#each FACES as face (face)}
            {@const faceBlocks = activeTemplate.mode === 'blocks' ? activeTemplate[face] : []}
            {@const faceLabel = face === 'front' ? '앞면' : '뒷면'}
            {@const otherFace = face === 'front' ? 'back' : 'front'}
            {@const otherFaceLabel = otherFace === 'front' ? '앞면' : '뒷면'}
            <section
              class="face-column"
              data-face={face}
              aria-label={face === 'front' ? '앞면 블록' : '뒷면 블록'}
            >
              <div class="face-head">
                <h3>{faceLabel}</h3>
                <span class="muted small">{faceBlocks.length}개</span>
              </div>
              {#if faceBlocks.length === 0}
                <p class="drop-hint face-warning" role="status">
                  {faceLabel}이 비었습니다. 필드를 추가하세요.
                </p>
              {:else}
                <ul class="block-list">
                  {#each faceBlocks as block, index (block.field_id)}
                    {@const key = blockMenuKey(face, block.field_id)}
                    <li
                      class="block-row"
                      data-block-row={block.field_id}
                      data-block-face={face}
                      tabindex="-1"
                    >
                      <div class="block-main">
                        <strong>{fieldName(definition, block.field_id)}</strong>
                        <span class="style-label">{blockStyleLabel(block.style)}</span>
                      </div>
                      <details class="block-menu">
                        <summary
                          aria-label={`${fieldName(definition, block.field_id)} ${faceLabel} 블록 메뉴`}
                          data-block-menu-field={block.field_id}
                          data-block-face={face}
                          class:disabled={readonly}
                        >
                          <Icon name="more" size={16} />
                        </summary>
                        <div class="menu-pop block-pop">
                          <MenuPanel role="menu">
                            {#if openStyleKey === key}
                              <p class="menu-heading">글자 스타일 변경</p>
                              {#each BLOCK_STYLES as option (option.id)}
                                <MenuItem
                                  role="menuitemradio"
                                  aria-checked={block.style === option.id}
                                  disabled={readonly}
                                  onclick={(event) => {
                                    closeMenu(event);
                                    changeStyle(face, block.field_id, option.id);
                                  }}
                                >
                                  <span class="style-check" aria-hidden="true">
                                    {block.style === option.id ? '✓' : ''}
                                  </span>
                                  {option.label}
                                </MenuItem>
                              {/each}
                              <MenuItem
                                role="menuitem"
                                disabled={readonly}
                                onclick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  openStyleKey = null;
                                }}
                              >
                                ← 뒤로
                              </MenuItem>
                            {:else}
                              <MenuItem
                                role="menuitem"
                                disabled={readonly || index === 0}
                                onclick={(event) => {
                                  closeMenu(event);
                                  void moveBlockRow(face, block.field_id, -1);
                                }}
                              >
                                ↑ 위로 이동
                              </MenuItem>
                              <MenuItem
                                role="menuitem"
                                disabled={readonly || index === faceBlocks.length - 1}
                                onclick={(event) => {
                                  closeMenu(event);
                                  void moveBlockRow(face, block.field_id, 1);
                                }}
                              >
                                ↓ 아래로 이동
                              </MenuItem>
                              <MenuItem
                                role="menuitem"
                                disabled={readonly || placedOn(otherFace, block.field_id)}
                                onclick={(event) => {
                                  closeMenu(event);
                                  void moveBlockToOtherFace(face, block.field_id);
                                }}
                              >
                                ↥ {otherFaceLabel}으로 옮기기
                              </MenuItem>
                              <MenuItem
                                role="menuitem"
                                aria-haspopup="menu"
                                disabled={readonly}
                                onclick={(event) => openStyleChooser(event, key)}
                              >
                                T 글자 스타일 변경
                              </MenuItem>
                              <MenuItem
                                role="menuitem"
                                danger
                                disabled={readonly}
                                onclick={(event) => {
                                  closeMenu(event);
                                  removeField(face, block.field_id);
                                }}
                              >
                                <Icon name="close" size={14} /> 블록 제거
                              </MenuItem>
                            {/if}
                          </MenuPanel>
                        </div>
                      </details>
                    </li>
                  {/each}
                </ul>
              {/if}
            </section>
          {/each}
        </div>
      </section>

      <BlockTemplatePreview
        {definition}
        {preview}
        {availability}
        {availabilityMessage}
        {previewFace}
        {selectedIndex}
        mobileHidden={mobileView !== 'preview'}
        online={app.online}
        onPreviewFaceChange={(face) => (previewFace = face)}
      />
    </div>
  {:else}
    <p class="muted small plain-note html-note">
      HTML/CSS 템플릿은 코드 편집기에서 편집합니다. 블록 편집기는 블록 방식 템플릿에만 사용합니다.
    </p>
  {/if}
</section>

<style>
  .block-template-editor {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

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

  .readonly-note,
  .plain-note {
    margin: 0;
    padding: 10px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .block-menu {
    position: relative;
    flex: 0 0 auto;
  }

  .block-menu > summary {
    display: grid;
    place-items: center;
    list-style: none;
    cursor: pointer;
    color: var(--dims-ink-muted);
  }

  .block-menu > summary::-webkit-details-marker {
    display: none;
  }

  .block-menu > summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .block-menu > summary.disabled {
    opacity: 0.5;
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

  .menu-heading {
    margin: 0;
    padding: 6px 10px 4px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 700;
  }

  .mobile-toggle {
    display: none;
    gap: 4px;
    padding: 4px;
    background: var(--dims-soft);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  .toggle-btn {
    flex: 1;
    min-height: 34px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .toggle-btn.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: var(--dims-shadow-control);
  }

  .blocks-layout {
    display: grid;
    grid-template-columns:
      minmax(168px, 0.95fr)
      minmax(250px, 1.55fr)
      minmax(250px, 1.85fr);
    gap: var(--dims-space-2);
    align-items: start;
    min-width: 0;
  }

  .editor-pane {
    min-width: 0;
  }

  .face-column {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
  }

  .face-head h3 {
    margin: 0;
    font-size: var(--dims-text-sm);
    font-weight: 700;
  }

  .block-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .editor-pane {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .faces-edit {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .face-column {
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .face-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .drop-hint {
    margin: 0;
    padding: var(--dims-space-2) var(--dims-space-1);
    border: 1px dashed var(--dims-border-strong);
    border-radius: var(--dims-radius);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    text-align: center;
  }

  .block-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 41px;
    padding: 4px 4px 4px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .block-row + .block-row {
    margin-top: 6px;
  }

  .block-row:focus {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .block-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
  }

  .block-main strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .style-label {
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .block-menu > summary {
    width: 32px;
    height: 32px;
    border-radius: var(--dims-radius-sm);
  }

  .plain-note {
    background: var(--dims-paper);
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .blocks-layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (max-width: 767px) {
    .mobile-toggle {
      display: flex;
    }

    .blocks-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .mobile-hidden {
      display: none;
    }

    .block-row {
      min-height: 34px;
      padding: 2px 2px 2px var(--dims-space-1);
    }

    .block-main {
      font-size: var(--dims-text-xs);
    }
  }

  :global(html[data-device='phone']) .mobile-toggle {
    display: flex;
  }

  :global(html[data-device='phone']) .blocks-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  :global(html[data-device='phone']) .mobile-hidden {
    display: none;
  }

  :global(html[data-device='phone']) .block-row {
    min-height: 34px;
    padding: 2px 2px 2px var(--dims-space-1);
  }

  :global(html[data-device='phone']) .block-main {
    font-size: var(--dims-text-xs);
  }
</style>
