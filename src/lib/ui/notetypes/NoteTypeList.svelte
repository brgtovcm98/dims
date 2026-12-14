<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    saveNoteTypeLocally,
    updateNoteTypeMetadataLocally
  } from '../../client/write/actions/entities.js';
  import type { NoteRow, NoteTypeRow, NoteTypeVersionRow } from '../../client/db/tables.js';
  import { cloneDefinitionWithNewIds } from '../../core/notetype/index.js';
  import { uuidv7 } from '../../core/ids/uuidv7.js';
  import { getRuntime } from '../runtime.js';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import TextField from '../components/TextField.svelte';
  import { buildNoteTypeListItems, definitionOfVersion, uniqueCloneName } from './model.js';

  const runtime = getRuntime();
  const store = runtime.store;

  let loading = $state(true);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);

  let types = $state<NoteTypeRow[]>([]);
  let versions = $state<NoteTypeVersionRow[]>([]);
  let notes = $state<NoteRow[]>([]);

  let renameTarget = $state<{ id: string; name: string } | null>(null);
  let renameValue = $state('');
  let renameError = $state('');

  let deleteTarget = $state<{ id: string; name: string } | null>(null);
  let duplicateTarget = $state<{ id: string; name: string } | null>(null);

  let items = $derived(buildNoteTypeListItems({ types, versions, notes }));
  let activeItems = $derived(items.filter((item) => !item.archived));
  let archivedItems = $derived(items.filter((item) => item.archived));

  let unsubscribe: (() => void) | null = null;

  onMount(() => {
    void load();
    unsubscribe = runtime.bus.subscribe((message) => {
      if (
        message.tables.some((table) => ['note_type', 'note_type_version', 'note'].includes(table))
      ) {
        void load();
      }
    });
  });

  onDestroy(() => {
    unsubscribe?.();
  });

  async function load() {
    loading = true;
    error = '';
    try {
      const [typeRows, versionRows, noteRows] = await Promise.all([
        store.db.note_type.toArray(),
        store.db.note_type_version.toArray(),
        store.db.note.toArray()
      ]);
      types = typeRows;
      versions = versionRows;
      notes = noteRows;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '노트 유형을 불러오지 못했습니다.';
    } finally {
      loading = false;
    }
  }

  function openRename(item: { id: string; name: string }) {
    renameTarget = { id: item.id, name: item.name };
    renameValue = item.name;
    renameError = '';
  }

  async function confirmRename() {
    const target = renameTarget;
    if (!target) return;
    const name = renameValue.trim();
    if (!name) {
      renameError = '이름을 입력하세요.';
      return;
    }
    busy = true;
    renameError = '';
    try {
      await updateNoteTypeMetadataLocally(store, { typeId: target.id, name });
      renameTarget = null;
      notice = '이름을 변경했습니다.';
      await load();
    } catch (cause) {
      renameError = cause instanceof Error ? cause.message : '이름을 변경하지 못했습니다.';
    } finally {
      busy = false;
    }
  }

  async function duplicate(item: { id: string; name: string }) {
    if (item.id === 'cloze' || item.id === 'type') {
      duplicateTarget = { id: item.id, name: item.name };
      return;
    }
    await runDuplicate(item.id, item.name);
  }

  async function confirmDuplicate() {
    const target = duplicateTarget;
    if (!target) return;
    duplicateTarget = null;
    await runDuplicate(target.id, target.name);
  }

  async function runDuplicate(typeId: string, sourceName: string) {
    busy = true;
    error = '';
    try {
      const sourceType = await store.db.note_type.get(typeId);
      if (!sourceType) throw new Error('복제할 노트 유형을 찾을 수 없습니다.');
      const version = await store.db.note_type_version.get(sourceType.current_version_id);
      const definition = definitionOfVersion(version);
      if (!version || !definition) throw new Error('노트 유형 정의를 찾을 수 없습니다.');

      const now = Date.now();
      const cloned = cloneDefinitionWithNewIds(definition, () => uuidv7(now));
      const newTypeId = uuidv7(now);
      const newVersionId = uuidv7(now);
      const name = uniqueCloneName(
        types.map((type) => type.name),
        sourceName
      );
      await saveNoteTypeLocally(store, {
        typeId: newTypeId,
        name,
        definition: cloned,
        versionId: newVersionId,
        parentId: null,
        now
      });
      notice = `"${name}" 유형을 만들었습니다. 필드와 템플릿 ID는 새로 발급했습니다.`;
      await load();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '복제하지 못했습니다.';
    } finally {
      busy = false;
    }
  }

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    busy = true;
    error = '';
    try {
      await updateNoteTypeMetadataLocally(store, {
        typeId: target.id,
        archivedAt: Date.now()
      });
      deleteTarget = null;
      notice = `"${target.name}" 유형을 보관했습니다. 새 노트 선택 목록에서 제외됩니다.`;
      await load();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '삭제하지 못했습니다.';
      deleteTarget = null;
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>노트 유형 관리 · Dims</title>
</svelte:head>

<div class="dims-page types-page">
  <header class="dims-page-header">
    <div>
      <h1>노트 유형 관리</h1>
      <p class="muted sub">기본 유형은 읽기 전용입니다. 복제한 사용자 유형을 편집해 사용하세요.</p>
    </div>
    <a class="primary" href={resolve('/(local)/note-types/new')}>+ 유형 만들기</a>
  </header>

  {#if error}
    <p class="message error" role="alert">{error}</p>
  {/if}
  {#if notice}
    <p class="message notice" role="status">{notice}</p>
  {/if}

  {#if loading}
    <p class="muted">불러오는 중…</p>
  {:else if activeItems.length === 0}
    <div class="empty dims-card">
      <p>노트 유형이 없습니다.</p>
      <a class="primary" href={resolve('/(local)/note-types/new')}>첫 유형 만들기</a>
    </div>
  {:else}
    <section aria-label="사용 중인 노트 유형">
      <ul class="type-list">
        {#each activeItems as item (item.id)}
          <li class="dims-card type-row">
            <div class="type-main">
              <div class="title-line">
                <h2>{item.name}</h2>
                <span class="pill">{item.builtin ? '기본' : '사용자'}</span>
                <span class="pill soft">v{item.versionNumber}</span>
              </div>
              <p class="meta">
                필드 {item.fieldCount}개 · 템플릿 {item.templateCount}개 · 사용 노트 {item.noteCount}개
              </p>
            </div>
            <div class="row-actions">
              <a class="link-button" href={resolve('/(local)/note-types/[id]', { id: item.id })}>
                {item.builtin ? '필드 보기' : '편집'}
              </a>
              {#if !item.builtin}
                <button type="button" class="link-button" onclick={() => openRename(item)}>
                  이름 변경
                </button>
                <button
                  type="button"
                  class="link-button"
                  onclick={() => duplicate(item)}
                  disabled={busy}
                >
                  복제
                </button>
                <button
                  type="button"
                  class="link-button danger"
                  onclick={() => (deleteTarget = { id: item.id, name: item.name })}
                  disabled={busy || item.noteCount > 0}
                  title={item.noteCount > 0
                    ? '노트가 사용 중인 유형은 삭제할 수 없습니다.'
                    : undefined}
                >
                  삭제
                </button>
              {:else}
                <button
                  type="button"
                  class="link-button"
                  onclick={() => duplicate(item)}
                  disabled={busy}
                >
                  복제
                </button>
              {/if}
            </div>
            {#if !item.builtin && item.noteCount > 0}
              <p class="hint">노트가 사용 중이어서 삭제할 수 없습니다.</p>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if archivedItems.length > 0}
    <section aria-label="보관된 노트 유형" class="archived">
      <h2>보관됨</h2>
      <ul class="type-list">
        {#each archivedItems as item (item.id)}
          <li class="dims-card type-row muted-row">
            <div class="type-main">
              <div class="title-line">
                <h2>{item.name}</h2>
                <span class="pill soft">보관됨</span>
              </div>
              <p class="meta">필드 {item.fieldCount}개 · 템플릿 {item.templateCount}개</p>
            </div>
            <div class="row-actions">
              <a class="link-button" href={resolve('/(local)/note-types/[id]', { id: item.id })}>
                필드 보기
              </a>
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<ConfirmDialog
  open={renameTarget !== null}
  title="유형 이름 변경"
  confirmLabel="저장"
  {busy}
  onconfirm={confirmRename}
  oncancel={() => (renameTarget = null)}
>
  <TextField label="이름" bind:value={renameValue} error={renameError} maxlength={80} />
</ConfirmDialog>

<ConfirmDialog
  open={deleteTarget !== null}
  title="노트 유형 삭제"
  description={`"${deleteTarget?.name ?? ''}" 유형을 신규 노트 선택 목록에서 제외합니다. 기존 노트와 정의는 보관되며 읽을 수 있습니다.`}
  confirmLabel="삭제"
  tone="danger"
  {busy}
  onconfirm={confirmDelete}
  oncancel={() => (deleteTarget = null)}
/>

<ConfirmDialog
  open={duplicateTarget !== null}
  title="기본 유형 복제"
  description="빈칸 치환과 입력 비교는 기본 유형에만 적용됩니다. 복제한 사용자 유형에서는 이 기능이 동작하지 않습니다."
  confirmLabel="복제"
  {busy}
  onconfirm={confirmDuplicate}
  oncancel={() => (duplicateTarget = null)}
/>

<style>
  .types-page {
    display: grid;
    gap: var(--dims-space-3);
  }

  .sub {
    margin-top: 4px;
  }

  .primary {
    display: inline-flex;
    align-items: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 650;
    white-space: nowrap;
  }

  .message {
    padding: var(--dims-space-1) var(--dims-space-2);
    border-radius: var(--dims-radius-sm);
    font-size: var(--dims-text-sm);
  }

  .error {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .notice {
    background: var(--dims-surface-success);
  }

  .type-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--dims-space-2);
  }

  .type-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
  }

  .type-main {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .title-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  h2 {
    font-size: var(--dims-text-md);
  }

  .pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--dims-active);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .pill.soft {
    color: var(--dims-ink-muted);
    background: var(--dims-soft);
    border: 1px solid var(--dims-border);
  }

  .meta,
  .hint {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }

  .link-button {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .link-button:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .link-button.danger {
    color: var(--dims-danger);
  }

  .link-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .hint {
    flex-basis: 100%;
  }

  .archived {
    display: grid;
    gap: var(--dims-space-2);
  }

  .archived h2 {
    font-size: var(--dims-text-md);
  }

  .muted-row {
    opacity: 0.8;
  }

  .empty {
    display: grid;
    justify-items: center;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    text-align: center;
  }
</style>
