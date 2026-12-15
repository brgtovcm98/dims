<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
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
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import TextField from '../components/TextField.svelte';
  import BlockTemplateEditor from '../note-types/BlockTemplateEditor.svelte';
  import HtmlCssEditor from '../note-types/HtmlCssEditor.svelte';
  import type { HtmlCssStarter } from '../note-types/html-css-editor.js';
  import { getRuntime } from '../runtime.js';
  import {
    buildBlankDefinition,
    computeExcludedStats,
    definitionsEqual,
    definitionOfVersion,
    fieldKindLabel,
    formatIssueMessage,
    nextVersionNumber,
    prepareDefinitionForSave,
    summarizeVersionDiff,
    templateLabel,
    type ExcludedStats,
    type VersionDiffSummary
  } from './model.js';

  let { typeId = null }: { typeId?: string | null } = $props();

  const runtime = getRuntime();
  const store = runtime.store;

  const isNew = $derived(typeId === null);

  let loading = $state(true);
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
    if (!originalDefinition) return true;
    return !definitionsEqual(draft, originalDefinition);
  });
  let noteCount = $derived(notes.length);

  function cloneDefinition(definition: NoteTypeDefinition): NoteTypeDefinition {
    return JSON.parse(JSON.stringify(definition)) as NoteTypeDefinition;
  }

  onMount(() => {
    void load();
    window.addEventListener('beforeunload', onBeforeUnload);
  });

  onDestroy(() => {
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
        const blank = buildBlankDefinition(() => uuidv7(Date.now()));
        draft = blank;
        selectedTemplateId = blank.templates[0]?.id ?? '';
        originalDefinition = null;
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
        name: typeRow.name,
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
      notice = '변경 사항이 없습니다.';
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
    pendingSave = {
      definition: prepared.definition,
      versionId: uuidv7(now),
      versionNumber: nextVersionNumber(versions, typeId, typeRow.current_version_id),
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
      // Dynamic target captured from beforeNavigate/back button.
      // eslint-disable-next-line svelte/no-navigation-without-resolve
      void goto(pending.href).catch(() => {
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
  <title>{isNew ? '노트 유형 만들기' : '노트 유형 편집'} · Dims</title>
</svelte:head>

<div class="dims-page editor-page">
  <header class="top-bar">
    <div class="top-left">
      <button type="button" class="back" onclick={goBack} aria-label="노트 유형 목록으로">
        ← 목록
      </button>
      <div>
        <h1>{isNew ? '노트 유형 만들기' : (typeRow?.name ?? '노트 유형')}</h1>
        {#if !isNew && typeRow}
          <p class="sub muted">
            <span class="pill">{builtin ? '기본' : archived ? '보관됨' : '사용자'}</span>
            <span>
              현재 버전 v{versions.length > 0
                ? nextVersionNumber(versions, typeRow.id, typeRow.current_version_id) - 1
                : 1}
            </span>
            <span>사용 노트 {noteCount}개</span>
          </p>
        {/if}
      </div>
    </div>
    {#if !readOnly}
      <button type="button" class="primary save" onclick={onSaveClick} disabled={busy}>
        {busy ? '저장 중…' : isNew ? '저장' : '새 버전 저장'}
      </button>
    {/if}
  </header>

  {#if loading}
    <p class="muted">불러오는 중…</p>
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

    {#if isNew}
      <div class="name-field">
        <TextField
          label="유형 이름"
          bind:value={newName}
          placeholder="예: 일본어 단어"
          maxlength={80}
        />
      </div>
    {/if}

    <nav class="tabs" aria-label="노트 유형 편집 탭">
      <button
        type="button"
        class:active={activeTab === 'fields'}
        aria-current={activeTab === 'fields' ? 'page' : undefined}
        onclick={() => changeTab('fields')}
      >
        필드
      </button>
      <button
        type="button"
        class:active={activeTab === 'templates'}
        aria-current={activeTab === 'templates' ? 'page' : undefined}
        onclick={() => changeTab('templates')}
      >
        카드 템플릿
      </button>
    </nav>

    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    {#if notice}
      <p class="notice" role="status">{notice}</p>
    {/if}
    {#if fieldError}
      <p class="error" role="alert">{fieldError}</p>
    {/if}

    {#if activeTab === 'templates'}
      <section class="dims-card templates-panel" aria-label="카드 템플릿">
        <div class="templates-toolbar">
          <div>
            <h2>카드 템플릿</h2>
            <p class="muted small">
              방향별로 필드를 앞면·뒷면에 배치하고 텍스트 스타일을 정합니다. 저장하지 않은 변경은 새
              버전 저장 확인창에 반영됩니다.
            </p>
          </div>
        </div>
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
          <div>
            <h2>필드</h2>
            <p class="muted small">
              표시 이름, 형식, 필수 여부, 정렬 기준과 입력 순서를 관리합니다.
            </p>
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

        <div class="field-table-wrap dims-card">
          <table>
            <thead>
              <tr>
                <th scope="col">표시 이름</th>
                <th scope="col">형식</th>
                <th scope="col">필수</th>
                <th scope="col">정렬 기준</th>
                <th scope="col">입력 순서</th>
                {#if !readOnly}<th scope="col"><span class="sr-only">삭제</span></th>{/if}
              </tr>
            </thead>
            <tbody>
              {#each draft.fields as field, index (field.id)}
                {@const isSort = draft.sort_field_id === field.id}
                {@const usage = fieldUsage(field)}
                <tr>
                  <td>
                    {#if !readOnly}
                      <input
                        type="text"
                        aria-label={`${field.name || '필드'} 표시 이름`}
                        value={field.name}
                        maxlength={80}
                        oninput={(event) =>
                          updateField(field.id, { name: event.currentTarget.value })}
                      />
                    {:else}
                      <span>{field.name}</span>
                    {/if}
                    {#if usage}<span class="field-usage muted small">{usage}</span>{/if}
                  </td>
                  <td>
                    {#if !readOnly}
                      <select
                        aria-label={`${field.name || '필드'} 형식`}
                        value={field.kind}
                        disabled={isSort}
                        onchange={(event) =>
                          updateField(field.id, { kind: event.currentTarget.value as FieldKind })}
                      >
                        <option value="markdown">Markdown</option>
                        <option value="image">이미지</option>
                        <option value="audio">오디오</option>
                      </select>
                    {:else}
                      {fieldKindLabel(field.kind)}
                    {/if}
                  </td>
                  <td>
                    {#if !readOnly}
                      <input
                        type="checkbox"
                        aria-label={`${field.name || '필드'} 필수`}
                        checked={field.required}
                        disabled={isSort}
                        onchange={(event) =>
                          updateField(field.id, { required: event.currentTarget.checked })}
                      />
                    {:else}
                      {field.required ? '필수' : '선택'}
                    {/if}
                  </td>
                  <td>
                    {#if !readOnly}
                      <input
                        type="radio"
                        name="sort-field"
                        aria-label={`${field.name || '필드'} 정렬 기준`}
                        checked={isSort}
                        disabled={noteCount > 0 || field.kind !== 'markdown' || !field.required}
                        onchange={() => {
                          if (!draft || readOnly) return;
                          touch();
                          draft = { ...draft, sort_field_id: field.id };
                        }}
                      />
                    {:else if isSort}
                      정렬 기준
                    {/if}
                  </td>
                  <td>
                    <div class="order-cell">
                      <span>{index + 1}</span>
                      {#if !readOnly}
                        <button
                          type="button"
                          class="icon-button"
                          aria-label={`${field.name || '필드'} 위로 이동`}
                          disabled={index === 0}
                          onclick={() => moveField(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          class="icon-button"
                          aria-label={`${field.name || '필드'} 아래로 이동`}
                          disabled={index === draft.fields.length - 1}
                          onclick={() => moveField(index, 1)}
                        >
                          ↓
                        </button>
                      {/if}
                    </div>
                  </td>
                  {#if !readOnly}
                    <td>
                      <button
                        type="button"
                        class="link-button danger"
                        aria-label={`${field.name || '필드'} 삭제`}
                        onclick={() => removeField(field)}
                      >
                        삭제
                      </button>
                    </td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        {#if !readOnly && noteCount > 0}
          <p class="muted small">
            노트 {noteCount}개가 사용 중인 유형은 정렬 기준을 변경할 수 없습니다. 바꾸려면 유형을
            복제하세요.
          </p>
        {/if}
        {#if !readOnly}
          <p class="muted small">
            정렬 기준 필드는 Markdown·필수여야 하며 삭제할 수 없습니다. 템플릿이 참조하는 필드는
            템플릿에서 연결을 해제하기 전까지 삭제할 수 없습니다.
          </p>
        {/if}
      </section>
    {/if}
  {/if}
</div>

<ConfirmDialog
  open={addOpen}
  title="필드 추가"
  confirmLabel="추가"
  onconfirm={confirmAddField}
  oncancel={() => (addOpen = false)}
>
  <TextField label="필드 이름" bind:value={newFieldName} error={addError} maxlength={80} />
  <label class="dialog-field">
    <span>형식</span>
    <select bind:value={newFieldKind}>
      <option value="markdown">Markdown</option>
      <option value="image">이미지</option>
      <option value="audio">오디오</option>
    </select>
  </label>
  <label class="dialog-check">
    <input type="checkbox" bind:checked={newFieldRequired} />
    <span>필수 필드</span>
  </label>
</ConfirmDialog>

<ConfirmDialog
  open={pendingSave !== null}
  title="새 버전으로 저장할까요?"
  confirmLabel="새 버전 저장"
  {busy}
  onconfirm={confirmSaveVersion}
  oncancel={() => (pendingSave = null)}
>
  {#if pendingSave}
    <p class="dialog-lead">
      <strong>v{pendingSave.versionNumber}</strong>을 새 버전으로 저장합니다. 적용 범위는 새로
      만드는 노트부터입니다.
    </p>
    <p class="muted">
      현재 버전을 유지하는 기존 노트: {pendingSave.noteCount}개. 기존 노트에는 P05에서 노트마다 새
      버전을 적용합니다.
    </p>
    <div class="dialog-section">
      <h3>바뀐 필드·템플릿</h3>
      {#if pendingSave.summary.changedLines.length === 0}
        <p class="muted">바뀐 항목이 없습니다.</p>
      {:else}
        <ul>
          {#each pendingSave.summary.changedLines as line (line)}
            <li>{line}</li>
          {/each}
        </ul>
      {/if}
    </div>
    <div class="dialog-section">
      <h3>기존 노트에 새 버전을 적용하면 제외될 필드와 템플릿</h3>
      {#if pendingSave.stats.fields.length === 0 && pendingSave.stats.templates.length === 0}
        <p class="muted">제외될 필드나 템플릿이 없습니다.</p>
      {:else}
        <ul>
          {#each pendingSave.stats.fields as stat (stat.item.id)}
            <li>필드 "{stat.item.name}" · 값이 있는 노트 {stat.noteCount}개</li>
          {/each}
          {#each pendingSave.stats.templates as stat (stat.item.id)}
            <li>템플릿 "{stat.item.name}" · 카드가 있는 노트 {stat.noteCount}개</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</ConfirmDialog>

<ConfirmDialog
  open={pendingBlocksConversion !== null}
  title="블록 방식으로 되돌리기"
  confirmLabel="블록으로 되돌리기"
  onconfirm={confirmBlocksConversion}
  oncancel={() => (pendingBlocksConversion = null)}
>
  {#if pendingBlocksConversion}
    <p class="dialog-lead">
      <strong>{pendingBlocksConversion.templateName}</strong> 템플릿의 HTML을 버리고 블록 방식으로 되돌립니다.
    </p>
    <div class="dialog-section">
      <h3>바뀌는 내용</h3>
      <ul>
        <li>
          버릴 HTML 줄: {pendingBlocksConversion.preview.lineCount}줄 (앞면
          {pendingBlocksConversion.preview.frontLineCount}줄, 뒷면
          {pendingBlocksConversion.preview.backLineCount}줄)
        </li>
        <li>
          블록으로 옮길 필드: {pendingBlocksConversion.preview.fieldCount}개 (블록
          {pendingBlocksConversion.preview.blockCount}개)
        </li>
      </ul>
    </div>
    <p class="muted small">유형 CSS는 유지됩니다.</p>
  {/if}
</ConfirmDialog>

<ConfirmDialog
  open={leaveOpen}
  title="저장하지 않은 변경"
  description="저장하지 않은 변경 사항이 있습니다. 나가면 변경 내용이 사라집니다."
  confirmLabel="나가기"
  tone="danger"
  onconfirm={confirmLeave}
  oncancel={cancelLeave}
/>

<style>
  .editor-page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
  }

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
    padding: 0 8px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--dims-space-1);
    margin-top: 4px;
    font-size: var(--dims-text-sm);
  }

  .pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--dims-active);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .primary,
  .secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    font-size: var(--dims-text-sm);
    font-weight: 650;
    white-space: nowrap;
  }

  .primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .secondary {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
  }

  .primary:disabled,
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

  .field-table-wrap {
    min-width: 0;
    max-width: 100%;
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: var(--dims-space-1) 12px;
    border-bottom: 1px solid var(--dims-border);
    text-align: left;
    vertical-align: middle;
  }

  th {
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-weight: 600;
    white-space: nowrap;
  }

  td input[type='text'],
  td select {
    width: 100%;
    min-width: 120px;
    max-width: 100%;
    min-height: var(--dims-field-compact-h);
    padding: 0 8px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
  }

  .field-usage {
    display: block;
    margin-top: 2px;
  }

  .order-cell {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .icon-button {
    width: 30px;
    height: 30px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
  }

  .icon-button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .link-button {
    min-height: 32px;
    padding: 0 8px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .link-button.danger {
    color: var(--dims-danger);
  }

  .templates-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    min-width: 0;
    max-width: 100%;
    padding: var(--dims-space-3);
  }

  .templates-toolbar {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .dialog-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .dialog-field select {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: var(--dims-field-h);
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .dialog-check {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
  }

  .dialog-lead {
    font-size: var(--dims-text-sm);
  }

  .dialog-section {
    display: grid;
    gap: 4px;
  }

  .dialog-section h3 {
    font-size: var(--dims-text-sm);
  }

  .dialog-section ul {
    margin: 0;
    padding-left: 18px;
    display: grid;
    gap: 2px;
    font-size: var(--dims-text-sm);
  }

  .link {
    text-decoration: underline;
  }

  @media (max-width: 767px) {
    .editor-page {
      padding-bottom: calc(var(--dims-space-3) + env(safe-area-inset-bottom));
    }

    .top-left {
      flex-direction: column;
      gap: var(--dims-space-1);
    }

    .top-bar {
      flex-wrap: nowrap;
    }
  }
</style>
