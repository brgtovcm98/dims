<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import {
    saveNoteTypeLocally,
    updateNoteTypeMetadataLocally
  } from '../../client/write/actions/entities.js';
  import type {
    CardRow,
    NoteRow,
    NoteTypeRow,
    NoteTypeVersionRow
  } from '../../client/db/tables.js';
  import {
    decompileTemplateHtml,
    diffVersions,
    htmlToBlocksPreview,
    isBuiltinNoteTypeId,
    serializeTemplateHtml,
    starterTemplate,
    templatesReferencingField,
    validateFieldName,
    type HtmlToBlocksPreview
  } from '../../core/notetype/index.js';
  import { uuidv7 } from '../../core/ids/uuidv7.js';
  import type {
    FieldKind,
    NoteTypeDefinition,
    NoteTypeField,
    NoteTypeTemplateHtml
  } from '../../shared/types.js';
  import { pathnameForResolve } from '../paths.js';
  import Icon from '../components/Icon.svelte';
  import Select from '../components/Select.svelte';
  import TextField from '../components/TextField.svelte';
  import NoteTypeFieldTable from './NoteTypeFieldTable.svelte';
  import BlockTemplateEditor from './BlockTemplateEditor.svelte';
  import HtmlCssEditor from './HtmlCssEditor.svelte';
  import NoteTypeEditorHeader from './NoteTypeEditorHeader.svelte';
  import NoteTypeFirstTemplate from './NoteTypeFirstTemplate.svelte';
  import NoteTypeEditorDialogs from './NoteTypeEditorDialogs.svelte';
  import { buildFirstCardPreview } from './note-type-preview.js';
  import type { HtmlCssStarter } from './html-css-editor.js';
  import { getRuntime } from '../runtime.js';
  import { app } from '../state/app.svelte.js';
  import {
    buildBlankDefinition,
    computeExcludedStats,
    definitionsEqual,
    definitionOfVersion,
    formatIssueMessage,
    nextVersionNumber,
    prepareDefinitionForSave,
    summarizeVersionDiff,
    templateLabel,
    versionNumber,
    type ExcludedStats,
    type VersionDiffSummary
  } from './model.js';

  let { typeId = null }: { typeId?: string | null } = $props();

  const runtime = getRuntime();
  const store = runtime.store;

  const isNew = $derived(typeId === null);

  let loading = $state(true);
  let showSkeleton = $state(false);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  let showErrors = $state(false);

  let typeRow = $state<NoteTypeRow | null>(null);
  let builtin = $state(false);
  let archived = $state(false);
  let versions = $state<NoteTypeVersionRow[]>([]);
  let notes = $state<NoteRow[]>([]);

  let newName = $state('');
  let startMethod = $state<'blank'>('blank');
  let editName = $state('');
  let editingTitle = $state(false);
  let draft = $state<NoteTypeDefinition | null>(null);
  let originalDefinition = $state<NoteTypeDefinition | null>(null);
  let activeTab = $state<'fields' | 'templates'>('fields');
  let selectedTemplateId = $state('');
  let htmlStarters = $state<Record<string, HtmlCssStarter>>({});
  let pendingBlocksConversion = $state<{
    templateId: string;
    templateName: string;
    preview: HtmlToBlocksPreview;
  } | null>(null);

  let fieldError = $state('');

  // D10 field-add dialog
  let addOpen = $state(false);
  let newFieldName = $state('');
  let newFieldKind = $state<FieldKind>('markdown');
  let newFieldRequired = $state(false);
  let addError = $state('');

  // P09 new-version confirmation
  let pendingSave = $state<{
    definition: NoteTypeDefinition;
    versionId: string;
    typeName: string;
    currentVersionNumber: number;
    versionNumber: number;
    summary: VersionDiffSummary;
    stats: ExcludedStats;
    noteCount: number;
  } | null>(null);

  let leaveOpen = $state(false);
  let pendingLeave = $state<{
    href: string;
    type: BeforeNavigate['type'];
    delta?: number;
  } | null>(null);
  let allowLeave = false;

  let readOnly = $derived(builtin || archived);
  let validationErrors = $derived(
    draft && !readOnly && showErrors ? prepareDefinitionForSave(draft).errors : []
  );
  let dirty = $derived.by(() => {
    if (!draft) return false;
    if (isNew && newName.trim() !== '') return true;
    if (nameChanged) return true;
    if (!originalDefinition) return true;
    return !definitionsEqual(draft, originalDefinition);
  });
  let noteCount = $derived(notes.length);
  let nameChanged = $derived(!isNew && typeRow !== null && editName.trim() !== typeRow.name);
  let firstCardPreview = $derived(buildFirstCardPreview(draft, isNew));

  function cloneDefinition(definition: NoteTypeDefinition): NoteTypeDefinition {
    return JSON.parse(JSON.stringify(definition)) as NoteTypeDefinition;
  }

  let skeletonTimer: number | undefined;

  onMount(() => {
    skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    void load();
    window.addEventListener('beforeunload', onBeforeUnload);
  });

  onDestroy(() => {
    if (skeletonTimer) window.clearTimeout(skeletonTimer);
    window.removeEventListener('beforeunload', onBeforeUnload);
  });

  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!readOnly && dirty) {
      event.preventDefault();
    }
  }

  // H 2절: guard internal SPA navigation (sidebar, links, browser back/forward);
  // full document unload stays on beforeunload above.
  beforeNavigate((navigation) => {
    if (allowLeave) {
      allowLeave = false;
      return;
    }
    if (readOnly || !dirty) return;
    if (navigation.willUnload || navigation.type === 'leave') return;
    navigation.cancel();
    const target = navigation.to?.url;
    pendingLeave = {
      href: target ? `${target.pathname}${target.search}${target.hash}` : '',
      type: navigation.type,
      ...(navigation.type === 'popstate' ? { delta: navigation.delta } : {})
    };
    leaveOpen = true;
  });

  async function load() {
    loading = true;
    error = '';
    notice = '';
    showErrors = false;
    fieldError = '';
    pendingBlocksConversion = null;
    htmlStarters = {};
    try {
      if (isNew) {
        typeRow = null;
        builtin = false;
        archived = false;
        newName = '';
        startMethod = 'blank';
        editName = '';
        editingTitle = false;
        const blank = buildBlankDefinition(() => uuidv7(Date.now()));
        draft = blank;
        selectedTemplateId = blank.templates[0]?.id ?? '';
        originalDefinition = cloneDefinition(blank);
        versions = [];
        notes = [];
        return;
      }
      if (!typeId) return;
      const row = await store.db.note_type.get(typeId);
      if (!row || row.deleted_at !== null) {
        error = '노트 유형을 찾을 수 없습니다.';
        draft = null;
        return;
      }
      const versionRow = await store.db.note_type_version.get(row.current_version_id);
      const definition = definitionOfVersion(versionRow);
      if (!definition) {
        error = '노트 유형 정의를 찾을 수 없습니다.';
        draft = null;
        return;
      }
      typeRow = row;
      builtin = isBuiltinNoteTypeId(row.id);
      archived = row.archived_at !== null;
      newName = row.name;
      editName = row.name;
      editingTitle = false;
      originalDefinition = cloneDefinition(definition);
      draft = cloneDefinition(definition);
      selectedTemplateId = definition.templates[0]?.id ?? '';
      const [versionRows, noteRows] = await Promise.all([
        store.db.note_type_version.where('type_id').equals(typeId).toArray(),
        store.db.note
          .filter((note) => note.deleted_at === null && note.notetype === typeId)
          .toArray()
      ]);
      versions = versionRows;
      notes = noteRows;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '노트 유형을 불러오지 못했습니다.';
    } finally {
      loading = false;
    }
  }

  function touch() {
    notice = '';
    fieldError = '';
    showErrors = false;
  }

  function setSortField(fieldId: string): void {
    if (!draft || readOnly) return;
    touch();
    draft = { ...draft, sort_field_id: fieldId };
  }

  function updateField(fieldId: string, patch: Partial<NoteTypeField>) {
    if (!draft || readOnly) return;
    touch();
    draft = {
      ...draft,
      fields: draft.fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field))
    };
  }

  function moveField(index: number, delta: number) {
    if (!draft || readOnly) return;
    const target = index + delta;
    if (target < 0 || target >= draft.fields.length) return;
    touch();
    const fields = [...draft.fields];
    const item = fields[index];
    const other = fields[target];
    if (!item || !other) return;
    fields[index] = other;
    fields[target] = item;
    draft = { ...draft, fields };
  }

  function removeField(field: NoteTypeField) {
    if (!draft || readOnly) return;
    touch();
    if (draft.sort_field_id === field.id) {
      fieldError = `"${field.name}" 필드는 정렬 기준이라 삭제할 수 없습니다.`;
      return;
    }
    const referencing = templatesReferencingField(draft, field.id);
    if (referencing.length > 0) {
      fieldError = `"${field.name}" 필드를 참조하는 템플릿이 있습니다: ${referencing
        .map(templateLabel)
        .join(', ')}. 템플릿에서 연결을 해제한 뒤 삭제하세요.`;
      return;
    }
    draft = {
      ...draft,
      fields: draft.fields.filter((candidate) => candidate.id !== field.id)
    };
  }

  function openAddField() {
    newFieldName = '';
    newFieldKind = 'markdown';
    newFieldRequired = false;
    addError = '';
    addOpen = true;
  }

  function confirmAddField() {
    if (!draft) return;
    const issues = validateFieldName(newFieldName, draft.fields);
    if (issues.length > 0) {
      addError = formatIssueMessage(issues[0]!);
      return;
    }
    const field: NoteTypeField = {
      id: uuidv7(Date.now()),
      name: newFieldName.trim(),
      kind: newFieldKind,
      required: newFieldRequired
    };
    touch();
    draft = { ...draft, fields: [...draft.fields, field] };
    addOpen = false;
  }

  function fieldUsage(field: NoteTypeField): string {
    if (!draft) return '';
    const referencing = templatesReferencingField(draft, field.id);
    if (referencing.length === 0) return '';
    return `템플릿 참조: ${referencing.map(templateLabel).join(', ')}`;
  }

  async function saveNewVersion(
    definition: NoteTypeDefinition,
    versionId: string,
    parentId: string | null
  ) {
    if (!typeRow || !typeId) return;
    busy = true;
    error = '';
    try {
      const plainDefinition = JSON.parse(JSON.stringify(definition)) as NoteTypeDefinition;
      await saveNoteTypeLocally(store, {
        typeId,
        name: isNew ? newName.trim() : editName.trim() || typeRow.name,
        definition: plainDefinition,
        versionId,
        parentId
      });
      pendingSave = null;
      notice = '새 버전을 저장했습니다. 새로 만드는 노트부터 이 버전을 사용합니다.';
      await load();
      notice = '새 버전을 저장했습니다. 새로 만드는 노트부터 이 버전을 사용합니다.';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '저장하지 못했습니다.';
    } finally {
      busy = false;
    }
  }

  async function onSaveClick() {
    if (!draft || readOnly) return;
    error = '';
    if (isNew) {
      if (!newName.trim()) {
        error = '유형 이름을 입력하세요.';
        return;
      }
      const prepared = prepareDefinitionForSave(draft);
      showErrors = true;
      if (prepared.errors.length > 0) {
        error = prepared.errors[0]!;
        return;
      }
      busy = true;
      try {
        const now = store.now();
        const createdId = uuidv7(now);
        const versionId = uuidv7(now);
        await saveNoteTypeLocally(store, {
          typeId: createdId,
          name: newName.trim(),
          definition: prepared.definition,
          versionId,
          parentId: null,
          now
        });
        allowLeave = true;
        await goto(resolve('/(local)/note-types/[id]', { id: createdId }));
      } catch (cause) {
        allowLeave = false;
        error = cause instanceof Error ? cause.message : '저장하지 못했습니다.';
      } finally {
        busy = false;
      }
      return;
    }

    if (!typeRow || !typeId || !originalDefinition) return;
    if (!dirty) {
      notice = '변경 사항이 없습니다.';
      return;
    }
    if (nameChanged && !editName.trim()) {
      error = '유형 이름을 입력하세요.';
      return;
    }
    const prepared = prepareDefinitionForSave(draft);
    showErrors = true;
    if (prepared.errors.length > 0) {
      error = prepared.errors[0]!;
      return;
    }

    const activeNotes = notes.filter((note) => note.deleted_at === null);
    const now = Date.now();
    const diff = diffVersions(originalDefinition, prepared.definition);
    if (!diff.changed) {
      if (nameChanged) {
        busy = true;
        error = '';
        try {
          await updateNoteTypeMetadataLocally(store, {
            typeId,
            name: editName.trim(),
            now: store.now()
          });
          await load();
          notice = '이름을 변경했습니다.';
        } catch (cause) {
          error = cause instanceof Error ? cause.message : '이름을 변경하지 못했습니다.';
        } finally {
          busy = false;
        }
      } else {
        notice = '변경 사항이 없습니다.';
      }
      return;
    }
    if (activeNotes.length === 0) {
      await saveNewVersion(prepared.definition, uuidv7(now), typeRow.current_version_id);
      return;
    }

    const summary = summarizeVersionDiff(diff, originalDefinition, prepared.definition);
    const noteIds = activeNotes.map((note) => note.id);
    const cards: CardRow[] =
      noteIds.length > 0 ? await store.db.card.where('note_id').anyOf(noteIds).toArray() : [];
    const stats = computeExcludedStats({
      notes: activeNotes,
      cards,
      fields: summary.excludedFields,
      templates: summary.excludedTemplates
    });
    const nextNumber = nextVersionNumber(versions, typeId, typeRow.current_version_id);
    const currentNumber = versionNumber(versions, typeRow.current_version_id);
    pendingSave = {
      definition: prepared.definition,
      versionId: uuidv7(now),
      typeName: editName.trim() || typeRow.name,
      currentVersionNumber: currentNumber,
      versionNumber: nextNumber > currentNumber ? nextNumber : currentNumber + 1,
      summary,
      stats,
      noteCount: activeNotes.length
    };
  }

  async function confirmSaveVersion() {
    const pending = pendingSave;
    if (!pending || !typeRow) return;
    await saveNewVersion(pending.definition, pending.versionId, typeRow.current_version_id);
  }

  async function changeTab(tab: 'fields' | 'templates') {
    activeTab = tab;
  }

  function handleTemplateChange(next: NoteTypeDefinition): void {
    if (readOnly) return;
    touch();
    draft = next;
  }

  function handleTemplateSelect(templateId: string): void {
    selectedTemplateId = templateId;
  }

  function handleModeChange(templateId: string, mode: 'blocks' | 'html'): void {
    if (!draft || readOnly) return;
    const template = draft.templates.find((candidate) => candidate.id === templateId);
    if (!template || template.mode === mode) return;
    if (mode === 'html') {
      if (template.mode !== 'blocks') return;
      const starter = starterTemplate({
        fields: draft.fields,
        blocks: { front: template.front, back: template.back }
      });
      const nextTemplate: NoteTypeTemplateHtml = {
        id: template.id,
        name: template.name,
        mode: 'html',
        front_html: serializeTemplateHtml(starter.frontHtml, draft.fields),
        back_html: serializeTemplateHtml(starter.backHtml, draft.fields)
      };
      // Remember the block-based starter for "시작 코드로 되돌리기". CSS is
      // intentionally not stored here so resetting never overwrites type CSS.
      htmlStarters = {
        ...htmlStarters,
        [templateId]: { frontHtml: starter.frontHtml, backHtml: starter.backHtml }
      };
      touch();
      draft = {
        ...draft,
        css: draft.css.trim() ? draft.css : starter.css,
        templates: draft.templates.map((candidate) =>
          candidate.id === templateId ? nextTemplate : candidate
        )
      };
      selectedTemplateId = templateId;
      return;
    }
    if (template.mode !== 'html') return;
    pendingBlocksConversion = {
      templateId,
      templateName: templateLabel(template),
      preview: htmlToBlocksPreview(template.front_html, template.back_html, draft.fields)
    };
  }

  function confirmBlocksConversion(): void {
    const pending = pendingBlocksConversion;
    pendingBlocksConversion = null;
    if (!pending || !draft || readOnly) return;
    const template = draft.templates.find((candidate) => candidate.id === pending.templateId);
    if (!template || template.mode !== 'html') return;
    touch();
    draft = {
      ...draft,
      templates: draft.templates.map((candidate) =>
        candidate.id === pending.templateId
          ? {
              id: candidate.id,
              name: candidate.name,
              mode: 'blocks' as const,
              front: pending.preview.front.map((block) => ({ ...block })),
              back: pending.preview.back.map((block) => ({ ...block }))
            }
          : candidate
      )
    };
    selectedTemplateId = pending.templateId;
  }

  function handleHtmlChange(
    templateId: string,
    code: { frontHtml: string; backHtml: string; css: string }
  ): void {
    if (!draft || readOnly) return;
    const fields = draft.fields;
    const templates = draft.templates.map((template) =>
      template.id === templateId && template.mode === 'html'
        ? {
            ...template,
            front_html: serializeTemplateHtml(code.frontHtml, fields),
            back_html: serializeTemplateHtml(code.backHtml, fields)
          }
        : template
    );
    touch();
    draft = { ...draft, css: code.css, templates };
  }

  function templateEditorHtml(template: NoteTypeTemplateHtml, face: 'front' | 'back'): string {
    if (!draft) return '';
    const source = face === 'front' ? (template.front_html ?? '') : (template.back_html ?? '');
    return decompileTemplateHtml(source, draft.fields);
  }

  function htmlStarterFor(template: NoteTypeTemplateHtml): HtmlCssStarter {
    const stored = htmlStarters[template.id];
    if (stored) return stored;
    if (!draft) return { frontHtml: template.front_html ?? '', backHtml: template.back_html ?? '' };
    const fallback = starterTemplate({
      fields: draft.fields,
      sortFieldId: draft.sort_field_id
    });
    // No `css` field: reset restores HTML only and preserves the type CSS.
    return { frontHtml: fallback.frontHtml, backHtml: fallback.backHtml };
  }

  function resetHtmlStarter(templateId: string): void {
    if (!draft || readOnly) return;
    const template = draft.templates.find(
      (candidate): candidate is NoteTypeTemplateHtml =>
        candidate.id === templateId && candidate.mode === 'html'
    );
    if (!template) return;
    const starter = htmlStarterFor(template);
    touch();
    draft = {
      ...draft,
      // CSS stays untouched: other HTML templates may share it (D 1절).
      templates: draft.templates.map((candidate) =>
        candidate.id === templateId && candidate.mode === 'html'
          ? {
              ...candidate,
              front_html: serializeTemplateHtml(starter.frontHtml, draft!.fields),
              back_html: serializeTemplateHtml(starter.backHtml, draft!.fields)
            }
          : candidate
      )
    };
  }

  function goBack() {
    if (!readOnly && dirty) {
      pendingLeave = {
        href: resolve('/(local)/note-types'),
        type: 'goto'
      };
      leaveOpen = true;
      return;
    }
    void goto(resolve('/(local)/note-types'));
  }

  function confirmLeave() {
    const pending = pendingLeave;
    pendingLeave = null;
    leaveOpen = false;
    if (!pending) return;
    allowLeave = true;
    if (pending.type === 'popstate' && pending.delta !== undefined) {
      window.history.go(pending.delta);
      return;
    }
    if (pending.href) {
      // Internal target captured before navigation; resolve() takes it as a pathname.
      void goto(resolve(pathnameForResolve(pending.href) as '')).catch(() => {
        allowLeave = false;
      });
      return;
    }
    allowLeave = false;
  }

  function cancelLeave() {
    pendingLeave = null;
    leaveOpen = false;
  }
</script>

<svelte:head>
  <title>{isNew ? '새 노트 유형' : '노트 유형 편집'} · Dims</title>
</svelte:head>

<div class="dims-page editor-page" class:templates-tab={!isNew && activeTab === 'templates'}>
  <NoteTypeEditorHeader
    {isNew}
    {busy}
    {readOnly}
    {typeRow}
    bind:editName
    bind:editingTitle
    templatesTab={!isNew && activeTab === 'templates'}
    onGoBack={goBack}
    {onSaveClick}
  />

  {#if loading}
    {#if showSkeleton}
      <div class="editor-loading-skeleton" aria-hidden="true">
        <div class="skeleton skeleton-field"></div>
        <div class="skeleton skeleton-field"></div>
        <div class="skeleton skeleton-preview"></div>
      </div>
    {/if}
  {:else if !draft}
    <p class="error" role="alert">{error || '노트 유형을 찾을 수 없습니다.'}</p>
    <a class="link" href={resolve('/(local)/note-types')}>노트 유형 목록으로</a>
  {:else}
    {#if readOnly}
      <p class="notice" role="status">
        {#if builtin}
          기본 유형은 직접 변경할 수 없습니다. 복제한 사용자 유형을 편집해 사용하세요.
        {:else}
          보관된 유형은 변경할 수 없습니다. 기존 노트는 이 정의로 계속 읽고 편집할 수 있습니다.
        {/if}
      </p>
    {/if}

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    {#if notice}
      <p class="notice" role="status">{notice}</p>
    {/if}
    {#if fieldError}
      <p class="error" role="alert">{fieldError}</p>
    {/if}

    {#if isNew}
      <div class="new-meta-grid">
        <div class="name-field">
          <TextField
            label="유형 이름"
            bind:value={newName}
            placeholder="예: 일본어 단어"
            maxlength={80}
          />
        </div>
        <label class="start-method">
          <span>시작 방식</span>
          <Select size="standard" bind:value={startMethod} aria-label="시작 방식">
            <option value="blank">직접 구성</option>
          </Select>
        </label>
      </div>

      <section class="fields-panel new-fields" aria-label="필드">
        <div class="fields-toolbar">
          <div class="fields-title">
            <h2>필드</h2>
          </div>
          <button type="button" class="secondary" onclick={openAddField}>+ 필드 추가</button>
        </div>
        {#if validationErrors.length > 0 && showErrors}
          <ul class="error-list" role="alert">
            {#each validationErrors as message, index (index)}
              <li>{message}</li>
            {/each}
          </ul>
        {/if}
        <NoteTypeFieldTable
          fields={draft.fields}
          sortFieldId={draft.sort_field_id}
          sortLocked={noteCount > 0}
          {fieldUsage}
          onUpdateField={updateField}
          onSetSortField={setSortField}
          onMoveField={moveField}
          onRemoveField={removeField}
        />
      </section>

      <NoteTypeFirstTemplate preview={firstCardPreview} db={store.db} online={app.online} />
    {:else}
      <nav class="tabs" aria-label="노트 유형 편집 탭">
        <button
          type="button"
          class:active={activeTab === 'fields'}
          aria-current={activeTab === 'fields' ? 'page' : undefined}
          aria-label="필드"
          onclick={() => changeTab('fields')}
        >
          필드 <span class="tab-count">{draft.fields.length}</span>
        </button>
        <button
          type="button"
          class:active={activeTab === 'templates'}
          aria-current={activeTab === 'templates' ? 'page' : undefined}
          aria-label="카드 템플릿"
          onclick={() => changeTab('templates')}
        >
          카드 템플릿 <span class="tab-count">{draft.templates.length}</span>
        </button>
      </nav>

      {#if activeTab === 'templates'}
        <section class="templates-panel" aria-label="카드 템플릿">
          {#if validationErrors.length > 0 && showErrors}
            <ul class="error-list" role="alert">
              {#each validationErrors as message, index (index)}
                <li>{message}</li>
              {/each}
            </ul>
          {/if}
          <BlockTemplateEditor
            definition={draft}
            templateId={selectedTemplateId}
            readonly={readOnly}
            onModeChange={handleModeChange}
            onSelectTemplate={handleTemplateSelect}
            onChange={handleTemplateChange}
          >
            {#snippet htmlEditor(template)}
              <HtmlCssEditor
                fields={draft?.fields ?? []}
                readonly={readOnly}
                online={app.online}
                frontHtml={templateEditorHtml(template, 'front')}
                backHtml={templateEditorHtml(template, 'back')}
                css={draft?.css ?? ''}
                sortFieldId={draft?.sort_field_id}
                starter={htmlStarterFor(template)}
                onresetstarter={() => resetHtmlStarter(template.id)}
                onchange={(code) => {
                  if (draft) handleHtmlChange(template.id, code);
                }}
              />
            {/snippet}
          </BlockTemplateEditor>
        </section>
      {:else}
        <section class="fields-panel" aria-label="필드 관리">
          <div class="fields-toolbar">
            <div class="fields-title">
              <h2>필드 순서</h2>
              <p class="muted small">이 순서대로 노트 입력란이 표시됩니다.</p>
            </div>
            {#if !readOnly}
              <button type="button" class="secondary" onclick={openAddField}>+ 필드 추가</button>
            {/if}
          </div>

          {#if validationErrors.length > 0 && showErrors}
            <ul class="error-list" role="alert">
              {#each validationErrors as message, index (index)}
                <li>{message}</li>
              {/each}
            </ul>
          {/if}

          <NoteTypeFieldTable
            fields={draft.fields}
            sortFieldId={draft.sort_field_id}
            {readOnly}
            sortLocked={noteCount > 0}
            {fieldUsage}
            onUpdateField={updateField}
            onSetSortField={setSortField}
            onMoveField={moveField}
            onRemoveField={removeField}
          />

          {#if !readOnly && noteCount > 0}
            <p class="muted small">
              노트 {noteCount}개가 사용 중인 유형은 정렬 기준을 변경할 수 없습니다. 바꾸려면 유형을
              복제하세요.
            </p>
          {/if}
          {#if !readOnly}
            <p class="muted small">
              정렬 기준 필드는 텍스트·필수여야 하며 삭제할 수 없습니다. 템플릿이 참조하는 필드는
              템플릿에서 연결을 해제하기 전까지 삭제할 수 없습니다.
            </p>
            <p class="version-note">
              <Icon name="help" size={16} />
              변경 사항은 새 노트부터 적용됩니다. 기존 노트 {noteCount}개는 현재 버전을 유지합니다.
            </p>
          {/if}
        </section>
      {/if}
    {/if}
  {/if}
</div>

<NoteTypeEditorDialogs
  {addOpen}
  bind:newFieldName
  bind:newFieldKind
  bind:newFieldRequired
  {addError}
  onConfirmAddField={confirmAddField}
  onCancelAddField={() => (addOpen = false)}
  {pendingSave}
  {busy}
  onConfirmSaveVersion={confirmSaveVersion}
  onCancelSaveVersion={() => (pendingSave = null)}
  {pendingBlocksConversion}
  typeName={editName || typeRow?.name || '노트 유형'}
  onConfirmBlocksConversion={confirmBlocksConversion}
  onCancelBlocksConversion={() => (pendingBlocksConversion = null)}
  {leaveOpen}
  onConfirmLeave={confirmLeave}
  onCancelLeave={cancelLeave}
/>

<style>
  .editor-page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  .editor-loading-skeleton {
    display: grid;
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
  }

  .skeleton-field {
    height: var(--dims-field-h);
    border-radius: var(--dims-radius);
  }

  .skeleton-preview {
    height: 180px;
    border-radius: var(--dims-radius-lg);
  }

  .secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--dims-space-1);
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border-radius: var(--dims-button-radius);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    white-space: nowrap;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    color: var(--dims-ink);
  }

  .secondary:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .secondary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .name-field {
    max-width: 420px;
  }

  .tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--dims-border);
  }

  .tabs button {
    min-height: 40px;
    padding: 0 12px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--dims-ink-muted);
    font-weight: 600;
  }

  .tabs button.active {
    border-bottom-color: var(--dims-ink);
    color: var(--dims-ink);
  }

  .notice,
  .error {
    padding: var(--dims-space-1) var(--dims-space-2);
    border-radius: var(--dims-radius-sm);
    font-size: var(--dims-text-sm);
  }

  .notice {
    background: var(--dims-surface-success);
  }

  .error {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .error-list {
    margin: 0;
    padding: var(--dims-space-1) var(--dims-space-2) var(--dims-space-1) 28px;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
  }

  .fields-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  .fields-toolbar {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .small {
    font-size: var(--dims-text-sm);
  }

  .templates-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

  .link {
    text-decoration: underline;
  }

  .editor-page {
    width: 100%;
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
    margin: 0 auto;
    padding: 42px var(--dims-page-pad-x) var(--dims-space-4);
    gap: var(--dims-space-3);
  }

  .new-meta-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--dims-space-3);
    align-items: end;
  }

  .name-field {
    max-width: none;
  }

  .start-method {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink);
  }

  .fields-title {
    display: flex;
    align-items: baseline;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .fields-title h2 {
    font-size: var(--dims-text-lg);
    font-weight: 700;
  }

  .fields-title p {
    margin: 0;
  }

  .tabs {
    gap: 2rem;
    border-bottom: 1px solid var(--dims-line);
  }

  .tabs button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 46px;
    padding: 0 0 0.75rem;
    margin-bottom: -1px;
    border-bottom: 3px solid transparent;
    font-size: var(--dims-text-md);
    font-weight: 600;
  }

  .tabs button.active {
    border-bottom-color: var(--dims-ink);
    font-weight: 700;
  }

  .tab-count {
    display: inline-grid;
    place-items: center;
    min-width: 1.375rem;
    height: 1.375rem;
    padding: 0 0.375rem;
    border-radius: 0.25rem;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    line-height: 1;
  }

  .fields-panel {
    gap: var(--dims-space-2);
  }

  .version-note {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .version-note :global(svg) {
    flex: 0 0 auto;
    color: var(--dims-ink-muted);
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .editor-page {
      padding: 32px var(--dims-space-3) var(--dims-space-4);
    }
  }

  @media (max-width: 767px) {
    .editor-page {
      padding: 0 var(--dims-space-2) calc(var(--dims-space-3) + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }

    .new-meta-grid {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--dims-space-2);
    }

    .tabs {
      gap: 1.25rem;
      overflow-x: auto;
    }

    .tabs button {
      min-height: 44px;
      font-size: var(--dims-text-sm);
      white-space: nowrap;
    }
  }

  :global(html[data-device='phone']) .editor-page {
    padding: 0 var(--dims-space-2) calc(var(--dims-space-3) + env(safe-area-inset-bottom));
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .new-meta-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .tabs {
    gap: 1.25rem;
    overflow-x: auto;
  }

  :global(html[data-device='phone']) .tabs button {
    min-height: 44px;
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  @media (max-width: 767px) {
    .secondary {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .secondary {
    min-height: var(--dims-field-h);
  }
</style>
