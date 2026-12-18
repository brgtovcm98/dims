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
  import Badge from '../components/Badge.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Icon from '../components/Icon.svelte';
  import MenuItem from '../components/MenuItem.svelte';
  import MenuPanel from '../components/MenuPanel.svelte';
  import TextField from '../components/TextField.svelte';
  import { hrefSuffix } from '../paths.js';
  import {
    buildNoteTypeListItems,
    builtinTypeDescription,
    definitionOfVersion,
    splitNoteTypeListItems,
    uniqueCloneName,
    userTypeMenuItems,
    type NoteTypeListItem,
    type UserTypeMenuItem
  } from './model.js';

  const runtime = getRuntime();
  const store = runtime.store;

  let loading = $state(true);
  let showSkeleton = $state(false);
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
  let sections = $derived(splitNoteTypeListItems(items));
  const settingsHref = resolve(`/(local)/settings${hrefSuffix({ query: { tab: 'types' } })}`);

  let unsubscribe: (() => void) | null = null;
  let skeletonTimer: number | undefined;

  onMount(() => {
    skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    void load();
    unsubscribe = runtime.bus.subscribe((message) => {
      if (
        message.tables.some((table) => ['note_type', 'note_type_version', 'note'].includes(table))
      ) {
        void load(false);
      }
    });
  });

  onDestroy(() => {
    if (skeletonTimer) window.clearTimeout(skeletonTimer);
    unsubscribe?.();
  });

  async function load(showLoading = true) {
    if (showLoading) loading = true;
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
      if (showLoading) loading = false;
    }
  }

  function closeMenus(): void {
    for (const details of document.querySelectorAll<HTMLDetailsElement>('details.type-menu')) {
      details.open = false;
    }
  }

  function handleMenuAction(item: NoteTypeListItem, menu: UserTypeMenuItem): void {
    closeMenus();
    if (menu.disabled) return;
    if (menu.action === 'rename') openRename(item);
    else if (menu.action === 'duplicate') void duplicate(item);
    else deleteTarget = { id: item.id, name: item.name };
  }

  function openRename(item: { id: string; name: string }) {
    closeMenus();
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
    closeMenus();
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
  <title>노트 유형 · Dims</title>
</svelte:head>

<div class="types-page">
  <header class="mobile-top">
    <a class="mobile-back" href={settingsHref}>
      <Icon name="chevronLeft" size={18} /> 설정
    </a>
    <h1 class="mobile-title">노트 유형</h1>
    <a class="mobile-create" href={resolve('/(local)/note-types/new')}>
      <Icon name="plus" size={15} /> 새 유형
    </a>
  </header>

  <header class="desktop-header">
    <h1>노트 유형</h1>
    <a class="primary" href={resolve('/(local)/note-types/new')}>
      <Icon name="plus" size={16} /> 새 유형 만들기
    </a>
  </header>

  {#if error}
    <p class="message error" role="alert">{error}</p>
  {/if}
  {#if notice}
    <p class="message notice" role="status">{notice}</p>
  {/if}

  {#if loading}
    {#if showSkeleton}
      <div class="type-list-skeleton" aria-hidden="true">
        <div class="skeleton skeleton-heading"></div>
        <div class="skeleton skeleton-card"></div>
        <div class="skeleton skeleton-card"></div>
      </div>
    {/if}
  {:else}
    <section class="type-section custom-section" aria-label="사용자 정의">
      <div class="section-head">
        <h2>사용자 정의</h2>
      </div>
      {#if sections.custom.length === 0}
        <div class="empty-custom">
          <p class="muted">아직 만든 사용자 정의 유형이 없습니다.</p>
          <a class="secondary-link" href={resolve('/(local)/note-types/new')}>
            <span class="empty-link-desktop">새 유형 만들기</span>
            <span class="empty-link-phone">새 유형</span>
          </a>
        </div>
      {:else}
        <ul class="type-list">
          {#each sections.custom as item (item.id)}
            <li class="dims-card type-card type-row">
              <span class="type-icon" aria-hidden="true">
                <Icon name="layoutTemplate" size={24} />
              </span>
              <div class="type-main">
                <div class="title-line">
                  <h3>
                    <a
                      class="type-name-link"
                      href={resolve('/(local)/note-types/[id]', { id: item.id })}
                      aria-label={`${item.name} 유형 편집`}
                    >
                      {item.name}
                    </a>
                  </h3>
                </div>
                <p class="meta">
                  필드 {item.fieldCount}개 · 카드 템플릿 {item.templateCount}개 · 노트 {item.noteCount}개
                </p>
                {#if item.noteCount > 0}
                  <p class="hint">노트가 사용 중이어서 삭제할 수 없습니다.</p>
                {/if}
              </div>
              <div class="row-actions">
                <a class="action-btn" href={resolve('/(local)/notes/new')}>
                  <Icon name="plus" size={15} /> 노트 추가
                </a>
                <a class="action-btn" href={resolve('/(local)/note-types/[id]', { id: item.id })}>
                  <Icon name="pencil" size={15} /> 유형 편집
                </a>
                <details class="type-menu more-menu">
                  <summary aria-label={`${item.name} 유형 메뉴`}>
                    <Icon name="more" size={20} />
                  </summary>
                  <div class="menu-pop">
                    <MenuPanel role="menu">
                      {#each userTypeMenuItems(item, busy) as menu (menu.action)}
                        <MenuItem
                          role="menuitem"
                          danger={menu.action === 'delete'}
                          disabled={menu.disabled}
                          title={menu.title}
                          onclick={() => handleMenuAction(item, menu)}
                        >
                          {#if menu.action === 'rename'}
                            <Icon name="pencil" size={15} />
                          {:else if menu.action === 'duplicate'}
                            <Icon name="copy" size={15} />
                          {:else}
                            <Icon name="trash" size={15} />
                          {/if}
                          {menu.label}
                        </MenuItem>
                      {/each}
                    </MenuPanel>
                  </div>
                </details>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="type-section builtin-section" aria-label="기본 제공">
      <div class="section-head">
        <h2 aria-label="기본 제공">
          <span class="desktop-label">기본 제공</span>
          <span class="mobile-label" aria-hidden="true">기본 유형(변경 불가)</span>
        </h2>
        <p class="section-note">기본 유형은 복제해서 편집할 수 있습니다.</p>
      </div>
      <ul class="builtin-list dims-card">
        {#each sections.builtin as item (item.id)}
          <li class="builtin-row type-row">
            <span class="lock-icon" aria-hidden="true"><Icon name="lock" size={17} /></span>
            <a
              class="builtin-name"
              href={resolve('/(local)/note-types/[id]', { id: item.id })}
              aria-label={`${item.name} 필드 보기`}
            >
              {item.name}
            </a>
            <span class="builtin-desc">{builtinTypeDescription(item.id)}</span>
            <span class="builtin-meta">
              필드 {item.fieldCount} · 템플릿 {item.templateCount} · 노트 {item.noteCount}개
            </span>
            <button
              type="button"
              class="action-btn copy-action"
              onclick={() => duplicate(item)}
              disabled={busy}
              aria-label={`${item.name} 복제`}
            >
              <Icon name="copy" size={15} /> 복제
            </button>
          </li>
        {/each}
      </ul>
    </section>

    {#if sections.archived.length > 0}
      <section class="type-section archived" aria-label="보관된 노트 유형">
        <div class="section-head"><h2>보관됨</h2></div>
        <ul class="type-list">
          {#each sections.archived as item (item.id)}
            <li class="dims-card type-card type-row muted-row">
              <span class="type-icon" aria-hidden="true">
                <Icon name="layoutTemplate" size={24} />
              </span>
              <div class="type-main">
                <div class="title-line">
                  <h3>{item.name}</h3>
                  <Badge label="보관됨" />
                </div>
                <p class="meta">
                  필드 {item.fieldCount}개 · 템플릿 {item.templateCount}개
                </p>
              </div>
              <div class="row-actions">
                <a class="action-btn" href={resolve('/(local)/note-types/[id]', { id: item.id })}>
                  필드 보기
                </a>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <div class="bottom-nav">
      <a class="back-settings" href={settingsHref}>
        <Icon name="back" size={16} /> 설정으로
      </a>
    </div>
  {/if}
</div>

<ConfirmDialog
  open={renameTarget !== null}
  title="유형 이름 변경"
  confirmLabel="저장"
  showClose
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
    width: 100%;
    max-width: calc(var(--dims-page-w) + var(--dims-page-pad-x) * 2);
    margin: 0 auto;
    padding: 42px var(--dims-page-pad-x) var(--dims-space-4);
    display: grid;
    gap: var(--dims-space-3);
    min-width: 0;
  }

  .mobile-top {
    display: none;
  }

  .desktop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding-bottom: var(--dims-space-2);
    border-bottom: 1px solid var(--dims-line);
  }

  h1 {
    font-size: var(--dims-text-26);
    line-height: var(--dims-leading-tight);
    font-weight: var(--dims-font-weight-bold);
  }

  .primary,
  .action-btn {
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

  .action-btn {
    border-color: var(--dims-border);
    background: var(--dims-paper);
    color: var(--dims-ink);
  }

  .action-btn:hover:not(:disabled) {
    background: var(--dims-soft);
  }

  .action-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .message {
    margin: 0;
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

  .type-list-skeleton {
    display: grid;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0;
  }

  .skeleton-heading {
    width: 120px;
    height: var(--dims-space-3);
  }

  .skeleton-card {
    height: 72px;
    border-radius: var(--dims-radius-card);
  }

  .type-section {
    display: grid;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--dims-space-2);
    flex-wrap: wrap;
  }

  .section-head h2 {
    font-size: var(--dims-text-lg);
    font-weight: 700;
    line-height: 1.35;
  }

  .mobile-label {
    display: none;
  }

  .section-note {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .type-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--dims-space-2);
  }

  .type-card {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    min-height: 104px;
    padding: var(--dims-space-2);
    min-width: 0;
  }

  .type-icon {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    flex: 0 0 auto;
    border-radius: var(--dims-radius-card);
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .type-main {
    display: grid;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .title-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  .title-line h3 {
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    color: var(--dims-ink);
  }

  .type-name-link {
    color: inherit;
  }

  .meta,
  .hint {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .hint {
    font-size: var(--dims-text-xs);
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex: 0 0 auto;
  }

  .more-menu {
    position: relative;
  }

  .more-menu summary {
    position: relative;
    list-style: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .more-menu summary::after {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: max(100%, var(--dims-field-h));
    height: max(100%, var(--dims-field-h));
    transform: translate(-50%, -50%);
  }

  .more-menu summary::-webkit-details-marker {
    display: none;
  }

  .more-menu summary:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  details:not([open]) > .menu-pop {
    display: none;
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    min-width: 160px;
  }

  .builtin-list {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow: hidden;
  }

  .builtin-row {
    display: grid;
    grid-template-columns: 24px 130px minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--dims-space-2);
    min-height: 80px;
    padding: var(--dims-space-2) var(--dims-space-3);
  }

  .builtin-row + .builtin-row {
    border-top: 1px solid var(--dims-line);
  }

  .lock-icon {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .builtin-name {
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    font-weight: 650;
  }

  .builtin-desc {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .builtin-meta {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .copy-action {
    min-height: var(--dims-button-h);
  }

  .empty-custom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
    border: 1px dashed var(--dims-border);
    border-radius: var(--dims-radius-card);
  }

  .empty-custom p {
    min-width: 0;
  }

  .secondary-link {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
    min-height: 36px;
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-sm);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .empty-link-phone {
    display: none;
  }

  .muted-row {
    opacity: 0.8;
  }

  .bottom-nav {
    padding-top: var(--dims-space-1);
  }

  .back-settings {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  @media (min-width: 768px) and (max-width: 1023px) {
    .types-page {
      padding: 32px var(--dims-space-3) var(--dims-space-4);
    }

    .builtin-row {
      grid-template-columns: 24px minmax(0, 1fr) auto;
      grid-template-areas:
        'lock name copy'
        '. desc desc'
        '. meta meta';
      row-gap: 4px;
    }

    .lock-icon {
      grid-area: lock;
    }

    .builtin-name {
      grid-area: name;
    }

    .builtin-desc {
      grid-area: desc;
    }

    .builtin-meta {
      grid-area: meta;
    }

    .copy-action {
      grid-area: copy;
    }
  }

  @media (max-width: 767px) {
    .types-page {
      padding: 0 0 calc(84px + env(safe-area-inset-bottom));
      gap: var(--dims-space-2);
    }

    .desktop-header,
    .section-note,
    .bottom-nav,
    .type-icon,
    .builtin-desc,
    .hint {
      display: none;
    }

    .mobile-top {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: var(--dims-space-1);
      min-height: 56px;
      padding: env(safe-area-inset-top) var(--dims-space-2) 0;
      border-bottom: 1px solid var(--dims-line);
      background: var(--dims-canvas);
    }

    .mobile-back {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      color: var(--dims-ink-muted);
      font-size: var(--dims-text-sm);
      font-weight: 500;
      white-space: nowrap;
    }

    .mobile-title {
      color: var(--dims-ink);
      font-size: var(--dims-text-16);
      font-weight: var(--dims-font-weight-bold);
    }

    .mobile-create {
      justify-self: end;
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      min-height: 32px;
      padding: 0 10px;
      border-radius: var(--dims-radius-sm);
      background: var(--dims-ink);
      color: var(--dims-on-primary);
      font-size: var(--dims-text-sm);
      font-weight: 600;
      white-space: nowrap;
    }

    .type-section {
      padding: 0 var(--dims-space-2);
      gap: var(--dims-space-1);
    }

    .section-head h2 {
      font-size: var(--dims-text-xs);
      color: var(--dims-ink-muted);
      font-weight: 600;
    }

    .desktop-label {
      display: none;
    }

    .mobile-label {
      display: inline;
    }

    .type-card {
      min-height: 0;
      padding: var(--dims-space-2);
      gap: var(--dims-space-1);
      align-items: flex-start;
    }

    .type-main {
      gap: 4px;
    }

    .type-name-link {
      font-size: var(--dims-text-md);
    }

    .meta {
      font-size: var(--dims-text-xs);
    }

    .row-actions .action-btn {
      display: none;
    }

    .more-menu summary {
      width: 36px;
      height: 36px;
    }

    .builtin-list {
      border-radius: var(--dims-radius-card);
    }

    .builtin-row {
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: var(--dims-space-1);
      min-height: 0;
      padding: var(--dims-space-2);
    }

    .lock-icon {
      display: none;
    }

    .builtin-name {
      font-size: var(--dims-text-md);
    }

    .builtin-meta {
      grid-column: 1;
      font-size: var(--dims-text-xs);
      white-space: normal;
    }

    .copy-action {
      grid-column: 2;
      grid-row: 1 / span 2;
      min-height: var(--dims-field-h);
    }

    .empty-custom {
      padding: var(--dims-space-2);
    }

    .empty-link-desktop {
      display: none;
    }

    .empty-link-phone {
      display: inline;
    }
  }

  :global(html[data-device='phone']) .types-page {
    padding: 0 0 calc(84px + env(safe-area-inset-bottom));
    gap: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .desktop-header,
  :global(html[data-device='phone']) .section-note,
  :global(html[data-device='phone']) .bottom-nav,
  :global(html[data-device='phone']) .type-icon,
  :global(html[data-device='phone']) .builtin-desc,
  :global(html[data-device='phone']) .hint {
    display: none;
  }

  :global(html[data-device='phone']) .mobile-top {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: 56px;
    padding: env(safe-area-inset-top) var(--dims-space-2) 0;
    border-bottom: 1px solid var(--dims-line);
    background: var(--dims-canvas);
  }

  :global(html[data-device='phone']) .mobile-back {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .mobile-title {
    color: var(--dims-ink);
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
  }

  :global(html[data-device='phone']) .mobile-create {
    justify-self: end;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 32px;
    padding: 0 10px;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  :global(html[data-device='phone']) .type-section {
    padding: 0 var(--dims-space-2);
    gap: var(--dims-space-1);
  }

  :global(html[data-device='phone']) .section-head h2 {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    font-weight: 600;
  }

  :global(html[data-device='phone']) .desktop-label {
    display: none;
  }

  :global(html[data-device='phone']) .mobile-label {
    display: inline;
  }

  :global(html[data-device='phone']) .type-card {
    min-height: 0;
    padding: var(--dims-space-2);
    gap: var(--dims-space-1);
    align-items: flex-start;
  }

  :global(html[data-device='phone']) .type-main {
    gap: 4px;
  }

  :global(html[data-device='phone']) .type-name-link {
    font-size: var(--dims-text-md);
  }

  :global(html[data-device='phone']) .meta {
    font-size: var(--dims-text-xs);
  }

  :global(html[data-device='phone']) .row-actions .action-btn {
    display: none;
  }

  :global(html[data-device='phone']) .more-menu summary {
    width: 36px;
    height: 36px;
  }

  :global(html[data-device='phone']) .builtin-list {
    border-radius: var(--dims-radius-card);
  }

  :global(html[data-device='phone']) .builtin-row {
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: var(--dims-space-1);
    min-height: 0;
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .lock-icon {
    display: none;
  }

  :global(html[data-device='phone']) .builtin-name {
    font-size: var(--dims-text-md);
  }

  :global(html[data-device='phone']) .builtin-meta {
    grid-column: 1;
    font-size: var(--dims-text-xs);
    white-space: normal;
  }

  :global(html[data-device='phone']) .copy-action {
    grid-column: 2;
    grid-row: 1 / span 2;
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .empty-custom {
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .empty-link-desktop {
    display: none;
  }

  :global(html[data-device='phone']) .empty-link-phone {
    display: inline;
  }
</style>
