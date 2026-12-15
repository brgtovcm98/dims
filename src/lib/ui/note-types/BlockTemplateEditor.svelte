<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
  import Icon from '../components/Icon.svelte';
  import { app } from '../state/app.svelte.js';
  import type { BlockStyle, NoteTypeDefinition, NoteTypeTemplateHtml } from '#lib/shared/types.js';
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
  const KIND_LABELS = { markdown: '텍스트', image: '이미지', audio: '오디오' } as const;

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
  const availabilityMessage = $derived.by(() => {
    if (!availability) return '';
    if (availability.requiredMissing.length > 0) {
      const names = availability.requiredMissing.map((id) => fieldName(definition, id));
      return `필수 필드가 비어 있습니다: ${names.join(', ')}. 카드가 생성되지 않습니다.`;
    }
    const emptyFaces: string[] = [];
    if (!availability.frontFilled) emptyFaces.push('앞면');
    if (!availability.backFilled) emptyFaces.push('뒷면');
    return `${emptyFaces.join('·')}에 값이 있는 블록이 없어 이 방향의 카드는 생성되지 않습니다.`;
  });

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

  function styleLabel(style: BlockStyle): string {
    return BLOCK_STYLES.find((option) => option.id === style)?.label ?? style;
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

  function blockMenuKey(face: TemplateFace, fieldId: string): string {
    return `${face}:${fieldId}`;
  }
</script>

<section class="block-template-editor" aria-label="블록 템플릿 편집" bind:this={rootElement}>
  <p class="visually-hidden" aria-live="polite" role="status">{liveMessage}</p>

  {#if readonly}
    <p class="readonly-note" role="note">기본 유형은 복제 후 편집할 수 있습니다.</p>
  {/if}

  <div class="template-toolbar">
    <label class="template-select">
      <span class="visually-hidden">템플릿 선택</span>
      <select
        aria-label="템플릿 선택"
        value={activeTemplateId}
        disabled={readonly || definition.templates.length === 0}
        onchange={handleTemplateSelect}
      >
        {#if definition.templates.length === 0}
          <option value="">템플릿 없음</option>
        {:else}
          {#each definition.templates as template (template.id)}
            <option value={template.id}>{template.name || '이름 없음'}</option>
          {/each}
        {/if}
      </select>
      <span class="select-chevron" aria-hidden="true"><Icon name="chevron" size={16} /></span>
    </label>

    <Button variant="secondary" disabled={readonly} onclick={handleAddTemplate}>
      + 템플릿 추가
    </Button>

    {#if activeTemplate}
      <details class="template-menu">
        <summary aria-label="템플릿 메뉴" class:disabled={readonly}>
          <Icon name="more" size={18} />
        </summary>
        <div class="menu-pop template-pop" role="menu">
          <label class="menu-name-field">
            <span>방향 이름</span>
            <input
              type="text"
              value={activeTemplate.name}
              disabled={readonly}
              aria-label="방향 이름"
              oninput={handleRenameTemplate}
            />
          </label>
          <button
            type="button"
            role="menuitem"
            disabled={readonly}
            onclick={(event) => {
              closeMenu(event);
              handleDuplicateTemplate();
            }}
          >
            <Icon name="copy" size={15} /> 복제
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={readonly || selectedIndex === 0}
            onclick={(event) => {
              closeMenu(event);
              handleMoveTemplate(activeTemplate.id, -1);
            }}
          >
            ↑ 위로 이동
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={readonly || selectedIndex === definition.templates.length - 1}
            onclick={(event) => {
              closeMenu(event);
              handleMoveTemplate(activeTemplate.id, 1);
            }}
          >
            ↓ 아래로 이동
          </button>
          <button
            type="button"
            role="menuitem"
            class="danger"
            disabled={readonly || definition.templates.length <= 1}
            onclick={(event) => {
              closeMenu(event);
              handleDeleteTemplate();
            }}
          >
            <Icon name="trash" size={15} /> 삭제
          </button>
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
          onclick={() => requestMode('blocks')}
        >
          블록
        </button>
        <button
          type="button"
          class:active={activeTemplate.mode === 'html'}
          aria-pressed={activeTemplate.mode === 'html'}
          disabled={!modeChangeAvailable || activeTemplate.mode === 'html'}
          onclick={() => requestMode('html')}
        >
          HTML/CSS
          {#if !onModeChange}<span class="soon">다음 단계</span>{/if}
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
      <aside class="palette-pane" class:mobile-hidden={mobileView !== 'edit'} aria-label="필드">
        <div class="pane-head">
          <h3>필드</h3>
        </div>
        {#if definition.fields.length === 0}
          <p class="muted small">필드가 없습니다. 필드 탭에서 필드를 추가하세요.</p>
        {:else}
          <ul class="field-list">
            {#each definition.fields as field (field.id)}
              <li
                class="field-row"
                title={`${field.required ? '필수' : '선택'} · ${KIND_LABELS[field.kind]}`}
              >
                <div class="field-main" role="group" aria-label={`${field.name || field.id} 필드`}>
                  <span class="field-kind-icon" aria-hidden="true">
                    {#if field.kind === 'image'}
                      <Icon name="image" size={15} />
                    {:else if field.kind === 'audio'}
                      <Icon name="audio" size={15} />
                    {:else}
                      T
                    {/if}
                  </span>
                  <strong>{field.name || field.id}</strong>
                </div>
                <div class="field-add-actions">
                  <button
                    type="button"
                    disabled={readonly || placedOn('front', field.id)}
                    onclick={() => addField(field.id, 'front')}
                  >
                    앞면에 추가
                  </button>
                  <button
                    type="button"
                    disabled={readonly || placedOn('back', field.id)}
                    onclick={() => addField(field.id, 'back')}
                  >
                    뒷면에 추가
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </aside>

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
                        <span class="style-label">{styleLabel(block.style)}</span>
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
                        <div class="menu-pop block-pop" role="menu">
                          {#if openStyleKey === key}
                            <p class="menu-heading">글자 스타일 변경</p>
                            {#each BLOCK_STYLES as option (option.id)}
                              <button
                                type="button"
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
                              </button>
                            {/each}
                            <button
                              type="button"
                              role="menuitem"
                              disabled={readonly}
                              onclick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                openStyleKey = null;
                              }}
                            >
                              ← 뒤로
                            </button>
                          {:else}
                            <button
                              type="button"
                              role="menuitem"
                              disabled={readonly || index === 0}
                              onclick={(event) => {
                                closeMenu(event);
                                void moveBlockRow(face, block.field_id, -1);
                              }}
                            >
                              ↑ 위로 이동
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              disabled={readonly || index === faceBlocks.length - 1}
                              onclick={(event) => {
                                closeMenu(event);
                                void moveBlockRow(face, block.field_id, 1);
                              }}
                            >
                              ↓ 아래로 이동
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              disabled={readonly || placedOn(otherFace, block.field_id)}
                              onclick={(event) => {
                                closeMenu(event);
                                void moveBlockToOtherFace(face, block.field_id);
                              }}
                            >
                              ↥ {otherFaceLabel}으로 옮기기
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              aria-haspopup="menu"
                              disabled={readonly}
                              onclick={(event) => openStyleChooser(event, key)}
                            >
                              T 글자 스타일 변경
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              class="danger"
                              disabled={readonly}
                              onclick={(event) => {
                                closeMenu(event);
                                removeField(face, block.field_id);
                              }}
                            >
                              <Icon name="close" size={14} /> 블록 제거
                            </button>
                          {/if}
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

      <section
        class="preview-pane"
        class:mobile-hidden={mobileView !== 'preview'}
        aria-label="미리보기"
      >
        <div class="preview-head">
          <div class="preview-title">
            <Icon name="eye" size={18} />
            <h3>카드 미리보기</h3>
          </div>
          <span class="preview-index">
            {selectedIndex + 1} / {definition.templates.length}
          </span>
        </div>
        <div class="preview-face-toggle" role="group" aria-label="미리보기 면 전환">
          <button
            type="button"
            class:active={previewFace === 'front'}
            aria-pressed={previewFace === 'front'}
            onclick={() => (previewFace = 'front')}
          >
            앞면
          </button>
          <button
            type="button"
            class:active={previewFace === 'back'}
            aria-pressed={previewFace === 'back'}
            onclick={() => (previewFace = 'back')}
          >
            뒷면
          </button>
        </div>
        {#if availability}
          <p class="status" class:warning={!availability.generatesCard} role="status">
            {#if availability.generatesCard}
              이 예시 값으로 카드가 생성됩니다.
            {:else}
              {availabilityMessage}
            {/if}
          </p>
        {/if}
        {#if preview}
          <div class="preview-stage">
            <CardView
              html={previewFace === 'front' ? preview.front : preview.back}
              mode={preview.mode}
              face={previewFace}
              css={preview.mode === 'html' ? definition.css : ''}
              online={app.online}
            />
          </div>
        {:else}
          <p class="muted small">미리보기할 방향이 없습니다.</p>
        {/if}
        <p class="muted small preview-note">값이 없는 선택 필드는 카드에서 숨깁니다.</p>
      </section>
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

  .template-select select {
    width: 100%;
    min-height: 42px;
    padding: 0 var(--dims-space-4) 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    appearance: none;
  }

  .template-select select:disabled {
    opacity: 0.6;
  }

  .select-chevron {
    position: absolute;
    right: 10px;
    display: grid;
    place-items: center;
    color: var(--dims-ink-muted);
    pointer-events: none;
  }

  .template-menu,
  .block-menu {
    position: relative;
    flex: 0 0 auto;
  }

  .template-menu > summary,
  .block-menu > summary {
    display: grid;
    place-items: center;
    list-style: none;
    cursor: pointer;
    color: var(--dims-ink-muted);
  }

  .template-menu > summary::-webkit-details-marker,
  .block-menu > summary::-webkit-details-marker {
    display: none;
  }

  .template-menu > summary {
    width: 36px;
    height: 40px;
    border-radius: var(--dims-radius-sm);
  }

  .template-menu > summary:hover,
  .block-menu > summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .template-menu > summary.disabled,
  .block-menu > summary.disabled {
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
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .template-pop {
    left: 0;
    right: auto;
    min-width: 220px;
  }

  .menu-pop button {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    width: 100%;
    min-height: 38px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }

  .menu-pop button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .menu-pop button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .menu-pop button.danger {
    color: var(--dims-danger);
  }

  .menu-heading {
    margin: 0;
    padding: 6px 10px 4px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 700;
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

  .palette-pane,
  .editor-pane,
  .preview-pane {
    min-width: 0;
  }

  .palette-pane,
  .face-column,
  .preview-pane {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-lg);
  }

  .palette-pane {
    padding: var(--dims-space-2) 0;
  }

  .pane-head {
    padding: 0 var(--dims-space-2) var(--dims-space-1);
  }

  .pane-head h3,
  .face-head h3,
  .preview-title h3 {
    margin: 0;
    font-size: var(--dims-text-sm);
    font-weight: 700;
  }

  .field-list,
  .block-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .field-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--dims-space-1) var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
  }

  .field-main {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .field-main strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--dims-text-sm);
  }

  .field-kind-icon {
    display: inline-grid;
    place-items: center;
    width: 16px;
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
    font-size: 11px;
  }

  .field-add-actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .field-add-actions button {
    min-height: 28px;
    padding: 0 var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .field-add-actions button:hover:not(:disabled) {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .field-add-actions button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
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

  .face-head,
  .preview-head {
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

  .preview-pane {
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    background: var(--dims-soft);
  }

  .preview-title {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--dims-ink);
  }

  .preview-index {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .preview-face-toggle {
    display: inline-flex;
    align-self: flex-start;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .preview-face-toggle button {
    min-height: 28px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .preview-face-toggle button.active {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .status {
    margin: 0;
    padding: var(--dims-space-1) 10px;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
  }

  .status.warning {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .preview-stage {
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-lg);
    background: var(--dims-paper);
    padding: var(--dims-space-3) var(--dims-space-2);
    min-height: 280px;
  }

  .preview-note {
    margin: 0;
    text-align: center;
  }

  .plain-note {
    background: var(--dims-paper);
  }

  @media (max-width: 1023px) {
    .toolbar-hint {
      flex-basis: 100%;
      text-align: left;
    }
  }

  @media (max-width: 767px) {
    .mobile-toggle {
      display: flex;
    }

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

    .blocks-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .mobile-hidden {
      display: none;
    }

    .palette-pane {
      padding: var(--dims-space-1) 0;
    }

    .field-row {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 5px var(--dims-space-1);
    }

    .field-main {
      flex: 1;
    }

    .field-add-actions {
      flex: 0 0 auto;
      flex-wrap: nowrap;
    }

    .field-add-actions button {
      min-height: 30px;
      padding: 0 6px;
      font-size: 10px;
    }

    .block-row {
      min-height: 34px;
      padding: 2px 2px 2px var(--dims-space-1);
    }

    .block-main {
      font-size: var(--dims-text-xs);
    }

    .preview-face-toggle {
      align-self: stretch;
      justify-content: center;
    }

    .preview-face-toggle button {
      flex: 1;
      min-height: 34px;
    }
  }
</style>
