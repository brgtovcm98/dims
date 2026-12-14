<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
  import StatusPill from '../components/StatusPill.svelte';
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

  type DragPayload =
    { kind: 'palette'; fieldId: string } | { kind: 'block'; fieldId: string; face: TemplateFace };

  let internalSelection = $state<string | null>(null);
  let mobileView = $state<'edit' | 'preview'>('edit');
  let dragging = $state<DragPayload | null>(null);
  let liveMessage = $state('');
  let rootElement = $state<HTMLElement>();

  const selectedId = $derived(templateId ?? internalSelection ?? definition.templates[0]?.id ?? '');
  const activeTemplate = $derived(
    definition.templates.find((template) => template.id === selectedId) ??
      definition.templates[0] ??
      null
  );
  const activeTemplateId = $derived(activeTemplate?.id ?? '');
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
  const showingHtmlEditor = $derived(Boolean(htmlEditor) && activeTemplate?.mode === 'html');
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
    onSelectTemplate?.(id);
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

  function changeStyle(face: TemplateFace, fieldId: string, event: Event): void {
    if (readonly || activeTemplate?.mode !== 'blocks') return;
    const value = (event.currentTarget as HTMLSelectElement).value as BlockStyle;
    emit(setBlockStyle(definition, activeTemplate.id, face, fieldId, value));
  }

  function announceMove(face: TemplateFace, position: number): void {
    liveMessage = `${face === 'front' ? '앞면' : '뒷면'} ${position}번째로 이동`;
  }

  async function focusMovedBlock(fieldId: string, face: TemplateFace): Promise<void> {
    await tick();
    if (!rootElement) return;
    const buttons = Array.from(
      rootElement.querySelectorAll<HTMLButtonElement>('button[data-block-field]')
    );
    const action = buttons.find(
      (button) => button.dataset.blockField === fieldId && button.dataset.blockFace === face
    );
    const rows = Array.from(rootElement.querySelectorAll<HTMLElement>('[data-block-row]'));
    const row = rows.find(
      (element) => element.dataset.blockRow === fieldId && element.dataset.blockFace === face
    );
    if (action && !action.disabled) action.focus();
    else row?.focus();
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
  }

  function handleAddFromMenu(fieldId: string, face: TemplateFace, event: Event): void {
    addField(fieldId, face);
    closeMenu(event);
  }

  function handleDragStart(event: DragEvent, payload: DragPayload): void {
    if (readonly) {
      event.preventDefault();
      return;
    }
    dragging = payload;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', JSON.stringify(payload));
    }
  }

  function handleDragEnd(): void {
    dragging = null;
  }

  function handleDragOver(event: DragEvent): void {
    if (!readonly) event.preventDefault();
  }

  function readDrag(event: DragEvent): DragPayload | null {
    if (dragging) return dragging;
    const raw = event.dataTransfer?.getData('text/plain') ?? '';
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DragPayload;
      if (parsed?.kind === 'palette' && typeof parsed.fieldId === 'string') return parsed;
      if (
        parsed?.kind === 'block' &&
        typeof parsed.fieldId === 'string' &&
        (parsed.face === 'front' || parsed.face === 'back')
      ) {
        return parsed;
      }
    } catch {
      // ignore malformed external drags
    }
    return null;
  }

  function handleDropOnFace(event: DragEvent, face: TemplateFace): void {
    event.preventDefault();
    const payload = readDrag(event);
    dragging = null;
    if (!payload || readonly || activeTemplate?.mode !== 'blocks') return;
    const blocks = activeTemplate[face];

    if (payload.kind === 'palette') {
      addField(payload.fieldId, face);
      return;
    }
    if (payload.face === face) {
      emit(moveBlock(definition, activeTemplate.id, face, payload.fieldId, face, blocks.length));
      return;
    }
    if (placedOn(face, payload.fieldId)) return;
    emit(
      moveBlock(definition, activeTemplate.id, payload.face, payload.fieldId, face, blocks.length)
    );
  }

  function handleDropOnBlock(event: DragEvent, face: TemplateFace, targetIndex: number): void {
    event.preventDefault();
    event.stopPropagation();
    const payload = readDrag(event);
    dragging = null;
    if (!payload || readonly || activeTemplate?.mode !== 'blocks') return;
    const blocks = activeTemplate[face];

    if (payload.kind === 'palette') {
      if (placedOn(face, payload.fieldId)) return;
      emit(addBlock(definition, activeTemplate.id, face, payload.fieldId, { index: targetIndex }));
      return;
    }

    if (payload.face === face) {
      const sourceIndex = blocks.findIndex((block) => block.field_id === payload.fieldId);
      if (sourceIndex < 0) return;
      const finalIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
      emit(moveBlock(definition, activeTemplate.id, face, payload.fieldId, face, finalIndex));
      return;
    }

    if (placedOn(face, payload.fieldId)) return;
    emit(
      moveBlock(definition, activeTemplate.id, payload.face, payload.fieldId, face, targetIndex)
    );
  }
</script>

<section class="block-template-editor" aria-label="블록 템플릿 편집" bind:this={rootElement}>
  <p class="visually-hidden" aria-live="polite" role="status">{liveMessage}</p>
  {#if !showingHtmlEditor}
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
  {/if}

  {#if readonly}
    <p class="readonly-note" role="note">기본 유형은 복제 후 편집할 수 있습니다.</p>
  {/if}

  <div class="layout" class:html-mode={showingHtmlEditor}>
    <section
      class="editor-pane"
      class:mobile-hidden={mobileView !== 'edit'}
      aria-label="템플릿 편집"
    >
      <div class="directions">
        <div class="section-head">
          <h3>카드 방향</h3>
          <Button variant="secondary" disabled={readonly} onclick={handleAddTemplate}>
            + 방향 추가
          </Button>
        </div>
        {#if definition.templates.length === 0}
          <p class="muted small">방향이 없습니다. 방향을 추가하세요.</p>
        {:else}
          <ul class="direction-list">
            {#each definition.templates as template, index (template.id)}
              <li class="direction-item" class:active={template.id === activeTemplateId}>
                <button
                  type="button"
                  class="direction-select"
                  aria-current={template.id === activeTemplateId ? 'true' : undefined}
                  onclick={() => selectTemplate(template.id)}
                >
                  <strong>{template.name || '이름 없음'}</strong>
                  <span class="mode-pill">{template.mode === 'blocks' ? '블록' : 'HTML/CSS'}</span>
                </button>
                <div class="direction-actions">
                  <button
                    type="button"
                    aria-label={`${template.name || '방향'} 위로 이동`}
                    disabled={readonly || index === 0}
                    onclick={() => handleMoveTemplate(template.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`${template.name || '방향'} 아래로 이동`}
                    disabled={readonly || index === definition.templates.length - 1}
                    onclick={() => handleMoveTemplate(template.id, 1)}
                  >
                    ↓
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      {#if activeTemplate}
        <div class="active-template">
          <label class="name-field">
            <span>방향 이름</span>
            <input
              type="text"
              value={activeTemplate.name}
              disabled={readonly}
              aria-label="방향 이름"
              oninput={handleRenameTemplate}
            />
          </label>
          <div class="mode-field">
            <span class="field-label">템플릿 방식</span>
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
          </div>
          <div class="template-actions">
            <Button variant="secondary" disabled={readonly} onclick={handleDuplicateTemplate}>
              복제
            </Button>
            <Button
              variant="secondary"
              disabled={readonly || definition.templates.length <= 1}
              onclick={handleDeleteTemplate}
            >
              삭제
            </Button>
          </div>
        </div>

        {#if activeTemplate.mode === 'blocks'}
          <section class="fields-palette" aria-label="필드">
            <div class="section-head">
              <h3>필드</h3>
              <span class="muted small">드래그하거나 추가 메뉴로 배치</span>
            </div>
            {#if definition.fields.length === 0}
              <p class="muted small">필드가 없습니다. 필드 탭에서 필드를 추가하세요.</p>
            {:else}
              <ul class="field-list">
                {#each definition.fields as field (field.id)}
                  <li class="field-row">
                    <div
                      class="field-item"
                      role="group"
                      aria-label={`${field.name || field.id} 필드`}
                      draggable={!readonly}
                      ondragstart={(event) =>
                        handleDragStart(event, { kind: 'palette', fieldId: field.id })}
                      ondragend={handleDragEnd}
                    >
                      <div class="field-main">
                        <strong>{field.name || field.id}</strong>
                        <span class="muted small">
                          {field.required ? '필수' : '선택'} · {KIND_LABELS[field.kind]}
                        </span>
                      </div>
                      <div class="placements">
                        {#if placedOn('front', field.id)}
                          <StatusPill label="앞면" tone="active" />
                        {/if}
                        {#if placedOn('back', field.id)}
                          <StatusPill label="뒷면" tone="review" />
                        {/if}
                      </div>
                    </div>
                    <details class="add-menu">
                      <summary aria-label={`${field.name || field.id} 추가 메뉴`}>추가</summary>
                      <div class="menu-pop">
                        <button
                          type="button"
                          disabled={readonly || placedOn('front', field.id)}
                          onclick={(event) => handleAddFromMenu(field.id, 'front', event)}
                        >
                          앞면에 추가
                        </button>
                        <button
                          type="button"
                          disabled={readonly || placedOn('back', field.id)}
                          onclick={(event) => handleAddFromMenu(field.id, 'back', event)}
                        >
                          뒷면에 추가
                        </button>
                      </div>
                    </details>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>

          <div class="faces-edit">
            {#each FACES as face (face)}
              {@const faceBlocks = activeTemplate.mode === 'blocks' ? activeTemplate[face] : []}
              <section
                class="face-column"
                aria-label={face === 'front' ? '앞면 블록' : '뒷면 블록'}
                ondragover={handleDragOver}
                ondrop={(event) => handleDropOnFace(event, face)}
              >
                <div class="section-head">
                  <h3>{face === 'front' ? '앞면' : '뒷면'}</h3>
                  <span class="muted small">{faceBlocks.length}개</span>
                </div>
                {#if faceBlocks.length === 0}
                  <p class="drop-hint face-warning" role="status">
                    {face === 'front' ? '앞면' : '뒷면'}이 비었습니다. 필드를 추가하세요.
                  </p>
                {:else}
                  <ul class="block-list">
                    {#each faceBlocks as block, index (block.field_id)}
                      {@const faceLabel = face === 'front' ? '앞면' : '뒷면'}
                      {@const otherFace = face === 'front' ? 'back' : 'front'}
                      {@const otherFaceLabel = otherFace === 'front' ? '앞면' : '뒷면'}
                      <li
                        class="block-row"
                        data-block-row={block.field_id}
                        data-block-face={face}
                        tabindex="-1"
                        draggable={!readonly}
                        ondragstart={(event) =>
                          handleDragStart(event, {
                            kind: 'block',
                            fieldId: block.field_id,
                            face
                          })}
                        ondragend={handleDragEnd}
                        ondragover={handleDragOver}
                        ondrop={(event) => handleDropOnBlock(event, face, index)}
                      >
                        <div class="block-main">
                          <span class="block-order">{index + 1}</span>
                          <strong>{fieldName(definition, block.field_id)}</strong>
                        </div>
                        <select
                          value={block.style}
                          disabled={readonly}
                          aria-label={`${fieldName(definition, block.field_id)} ${faceLabel} 텍스트 스타일`}
                          onchange={(event) => changeStyle(face, block.field_id, event)}
                        >
                          {#each BLOCK_STYLES as option (option.id)}
                            <option value={option.id}>{option.label}</option>
                          {/each}
                        </select>
                        <div class="block-actions">
                          <button
                            type="button"
                            aria-label={`${fieldName(definition, block.field_id)} ${faceLabel} 위로 이동`}
                            disabled={readonly || index === 0}
                            onclick={() => void moveBlockRow(face, block.field_id, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`${fieldName(definition, block.field_id)} ${faceLabel} 아래로 이동`}
                            disabled={readonly || index === faceBlocks.length - 1}
                            onclick={() => void moveBlockRow(face, block.field_id, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            class="cross-move"
                            data-block-field={block.field_id}
                            data-block-face={face}
                            aria-label={`${fieldName(definition, block.field_id)} 다른 면으로 이동 (${faceLabel} → ${otherFaceLabel})`}
                            disabled={readonly || placedOn(otherFace, block.field_id)}
                            onclick={() => void moveBlockToOtherFace(face, block.field_id)}
                          >
                            다른 면으로 이동
                          </button>
                          <button
                            type="button"
                            aria-label={`${fieldName(definition, block.field_id)} ${faceLabel} 제거`}
                            disabled={readonly}
                            onclick={() => removeField(face, block.field_id)}
                          >
                            제거
                          </button>
                        </div>
                      </li>
                    {/each}
                  </ul>
                {/if}
              </section>
            {/each}
          </div>
        {:else if htmlEditor}
          {@render htmlEditor(activeTemplate)}
        {:else}
          <p class="muted small html-note">
            HTML/CSS 템플릿은 코드 편집기에서 편집합니다. 블록 편집기는 블록 방식 템플릿에만
            사용합니다.
          </p>
        {/if}
      {/if}
    </section>

    {#if !showingHtmlEditor}
      <section
        class="preview-pane"
        class:mobile-hidden={mobileView !== 'preview'}
        aria-label="미리보기"
      >
        <div class="section-head">
          <h3>미리보기</h3>
          <span class="muted small">예시 값 기준</span>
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
          <div class="preview-faces">
            <div class="preview-face">
              <h4>앞면</h4>
              <CardView
                html={preview.front}
                mode={preview.mode}
                face="front"
                css={preview.mode === 'html' ? definition.css : ''}
              />
            </div>
            <div class="preview-face">
              <h4>뒷면</h4>
              <CardView
                html={preview.back}
                mode={preview.mode}
                face="back"
                css={preview.mode === 'html' ? definition.css : ''}
              />
            </div>
          </div>
        {:else}
          <p class="muted small">미리보기할 방향이 없습니다.</p>
        {/if}
      </section>
    {/if}
  </div>
</section>

<style>
  .block-template-editor {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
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
    min-height: var(--dims-button-h);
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
    box-shadow: 0 1px 2px rgb(20 20 20 / 10%);
  }

  .readonly-note {
    margin: 0;
    padding: 10px 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    gap: var(--dims-space-2);
    align-items: start;
  }

  .layout.html-mode {
    grid-template-columns: minmax(0, 1fr);
  }

  .editor-pane,
  .preview-pane {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .preview-pane {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    padding: var(--dims-space-2);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .directions,
  .fields-palette,
  .active-template {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .direction-list,
  .field-list,
  .block-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .direction-item {
    display: flex;
    align-items: center;
    gap: 4px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    padding: 4px;
  }

  .direction-item.active {
    border-color: var(--dims-ink);
    background: var(--dims-soft);
  }

  .direction-select {
    flex: 1;
    min-width: 0;
    min-height: 36px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    padding: 0 8px;
    text-align: left;
    font-size: var(--dims-text-sm);
  }

  .mode-pill {
    flex: 0 0 auto;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--dims-active);
    color: var(--dims-ink-muted);
    font-size: 11px;
  }

  .direction-actions,
  .block-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .direction-actions button,
  .block-actions button,
  .add-menu summary {
    min-height: 32px;
    min-width: 32px;
    padding: 0 6px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    cursor: pointer;
  }

  .direction-actions button:disabled,
  .block-actions button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .active-template {
    flex-direction: row;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: var(--dims-space-2);
  }

  .name-field {
    flex: 1;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .name-field input,
  .block-row select,
  .add-menu button {
    min-height: var(--dims-field-compact-h);
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  .template-actions {
    display: flex;
    gap: var(--dims-space-1);
  }

  .mode-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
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
    min-height: var(--dims-field-compact-h);
    padding: 0 10px;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    cursor: default;
  }

  .mode-switch button.active {
    background: var(--dims-paper);
    color: var(--dims-ink);
    box-shadow: 0 1px 2px rgb(20 20 20 / 10%);
  }

  .mode-switch button:not(.active) {
    opacity: 0.65;
  }

  .soon {
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--dims-active);
    font-size: 10px;
    font-weight: 500;
  }

  .field-row {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    padding: 6px 8px;
  }

  .field-item {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    cursor: grab;
  }

  .field-item:active {
    cursor: grabbing;
  }

  .field-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .placements {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .add-menu {
    position: relative;
    flex: 0 0 auto;
  }

  .add-menu summary {
    list-style: none;
  }

  .add-menu summary::-webkit-details-marker {
    display: none;
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 10;
    min-width: 140px;
    padding: 4px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .menu-pop button {
    width: 100%;
    text-align: left;
    border: 0;
  }

  .menu-pop button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .menu-pop button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .faces-edit {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-1);
  }

  .face-column {
    min-height: 180px;
    padding: var(--dims-space-1);
    border: 1px dashed var(--dims-border-strong);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .drop-hint {
    margin: 0;
    padding: var(--dims-space-2) var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    text-align: center;
  }

  .block-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    cursor: grab;
  }

  .block-row:active {
    cursor: grabbing;
  }

  .block-main {
    flex: 1;
    min-width: 90px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--dims-text-sm);
  }

  .block-order {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 999px;
    background: var(--dims-active);
    color: var(--dims-ink-muted);
    font-size: 11px;
  }

  .block-actions {
    flex: 0 0 auto;
    flex-wrap: wrap;
  }

  .block-row:focus {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .html-note {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    padding: var(--dims-space-2);
  }

  .status {
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-surface-success);
    color: var(--dims-review);
    font-size: var(--dims-text-xs);
  }

  .status.warning {
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
  }

  .preview-faces {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .preview-face {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-canvas);
  }

  .preview-face h4 {
    margin: 0;
    font-size: var(--dims-text-xs);
    font-weight: 650;
    color: var(--dims-ink-muted);
  }

  @media (max-width: 767px) {
    .mobile-toggle {
      display: flex;
    }

    .layout {
      display: block;
    }

    .mobile-hidden {
      display: none;
    }

    .faces-edit {
      grid-template-columns: 1fr;
    }
  }
</style>
