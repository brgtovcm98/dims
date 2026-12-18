<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { SvelteSet } from 'svelte/reactivity';
  import type {
    CardRow,
    DeckRow,
    NoteRow,
    NoteTagRow,
    NoteTypeRow,
    NoteTypeVersionRow
  } from '../../client/db/tables.js';
  import { isBuiltinNoteTypeId } from '../../core/notetype/builtins.js';
  import { renderFaces } from '../../core/render/index.js';
  import type { BuiltinNoteTypeId, RenderMode } from '../../core/render/types.js';
  import type { NoteTypeDefinition } from '../../shared/types.js';
  import { getRuntime } from '../runtime.js';
  import { app } from '../state/app.svelte.js';
  import { detectDevice } from '../device.js';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
  import Checkbox from '../components/Checkbox.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Icon from '../components/Icon.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import { NOTE_LIST_PHONE_QUERY } from './model.js';
  import { createHttpReviewApi } from './review-api.js';
  import {
    buildReviewItems,
    canRunReviewAction,
    groupReviewItems,
    REVIEW_OFFLINE_MESSAGE,
    reviewActionFor,
    reviewActionToast,
    reviewDeleteConfirmCopy,
    type ReviewDecision,
    type ReviewItem
  } from './review-model.js';

  let {
    notes,
    cards,
    tags = [],
    decks,
    types,
    versions,
    online,
    onRefresh
  }: {
    notes: readonly NoteRow[];
    cards: readonly CardRow[];
    tags?: readonly NoteTagRow[];
    decks: readonly DeckRow[];
    types: readonly NoteTypeRow[];
    versions: readonly NoteTypeVersionRow[];
    online: boolean;
    onRefresh: () => Promise<void> | void;
  } = $props();

  const api = createHttpReviewApi();
  const selected = new SvelteSet<string>();
  let selectedId = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');
  let authRequired = $state(false);
  let confirmItems = $state<ReviewItem[]>([]);
  let isPhone = $state(false);
  let deviceReady = $state(false);

  let items = $derived(buildReviewItems({ notes, cards, tags, decks, types }));
  let groups = $derived(groupReviewItems(items));
  let orderedItems = $derived([...groups.drafts, ...groups.pendingDeletes]);
  let selectedItem = $derived(items.find((item) => item.id === selectedId) ?? null);
  let selectedItems = $derived(items.filter((item) => selected.has(item.id)));
  let selectedCount = $derived(selectedItems.length);
  let allSelected = $derived(items.length > 0 && items.every((item) => selected.has(item.id)));
  let someSelected = $derived(selectedCount > 0 && !allSelected);
  let canAct = $derived(canRunReviewAction({ online, busy, count: 1 }));
  let canBulk = $derived(canRunReviewAction({ online, busy, count: selectedCount }));
  let confirmCopy = $derived(
    confirmItems.length > 0 ? reviewDeleteConfirmCopy(confirmItems) : { title: '', message: '' }
  );

  function titleOf(item: ReviewItem): string {
    return item.sortText || '(빈 노트)';
  }

  let preview = $derived.by(() => {
    const item = selectedItem;
    if (!item) return null;
    const versionRow = versions.find((row) => row.id === item.versionId);
    if (!versionRow) {
      return {
        front: '',
        back: '',
        mode: 'blocks' as RenderMode,
        css: '',
        error: '노트 유형 버전을 찾을 수 없어 미리보기를 표시하지 못했습니다.'
      };
    }
    const definition = versionRow.definition as NoteTypeDefinition;
    try {
      const input = isBuiltinNoteTypeId(item.notetype)
        ? {
            noteType: item.notetype as BuiltinNoteTypeId,
            cardOrd: 0,
            fields: item.fields,
            deckName: item.deckLabel,
            tags: item.tags
          }
        : {
            noteType: item.notetype,
            definition,
            templateId: definition.templates[0]?.id ?? '',
            fields: item.fields,
            deckName: item.deckLabel,
            tags: item.tags
          };
      const rendered = renderFaces(input);
      return {
        front: rendered.front,
        back: rendered.back,
        mode: rendered.mode as RenderMode,
        css: isBuiltinNoteTypeId(item.notetype) ? '' : definition.css,
        error: ''
      };
    } catch {
      return {
        front: '',
        back: '',
        mode: 'blocks' as RenderMode,
        css: '',
        error: '이 노트의 미리보기를 표시하지 못했습니다.'
      };
    }
  });

  onMount(() => {
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia(NOTE_LIST_PHONE_QUERY) : null;
    const update = () => {
      const coarsePointer =
        typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
      const shortSide = Math.min(
        window.screen?.width ?? Number.POSITIVE_INFINITY,
        window.screen?.height ?? Number.POSITIVE_INFINITY
      );
      isPhone =
        detectDevice({
          coarsePointer,
          shortSide,
          viewportWidth: window.innerWidth
        }) === 'phone' || Boolean(media?.matches);
      deviceReady = true;
    };
    update();
    media?.addEventListener?.('change', update);
    window.addEventListener('resize', update);
    return () => {
      media?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  });

  $effect(() => {
    if (!online) busy = false;
  });

  $effect(() => {
    if (!deviceReady || isPhone) return;
    if (selectedId !== null && !items.some((item) => item.id === selectedId)) {
      selectedId = orderedItems[0]?.id ?? null;
      return;
    }
    if (selectedId === null && orderedItems.length > 0) {
      selectedId = orderedItems[0]?.id ?? null;
    }
  });

  function toggle(id: string): void {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }

  function toggleAll(rows: readonly ReviewItem[]): void {
    if (rows.length === 0) return;
    const allSelected = rows.every((row) => selected.has(row.id));
    for (const row of rows) {
      if (allSelected) selected.delete(row.id);
      else selected.add(row.id);
    }
  }

  function selectItem(id: string): void {
    selectedId = id;
  }

  function closePreview(): void {
    selectedId = null;
  }

  function askConfirmDelete(targets: readonly ReviewItem[]): void {
    if (!canAct || targets.length === 0) return;
    confirmItems = [...targets];
  }

  async function runConfirm(): Promise<void> {
    const targets = confirmItems;
    confirmItems = [];
    if (targets.length > 0) await execute(targets, 'approve');
  }

  async function execute(targets: readonly ReviewItem[], decision: ReviewDecision): Promise<void> {
    if (!online || busy || targets.length === 0) return;
    busy = true;
    error = '';
    authRequired = false;
    let succeeded = 0;
    let failureMessage = '';
    let failureAuth = false;
    for (const item of targets) {
      const outcome = await api.act(reviewActionFor(item.status, decision), item.id);
      if (outcome.ok) {
        succeeded += 1;
        continue;
      }
      failureMessage = outcome.message;
      failureAuth = outcome.authRequired;
      if (outcome.authRequired) break;
    }

    if (succeeded > 0) {
      try {
        await getRuntime().engine.request('manual', { counts: false });
      } catch {
        // The server write already succeeded; the next manual sync retries the pull.
      }
      await onRefresh();
      for (const item of targets) selected.delete(item.id);
      if (selectedId && targets.some((item) => item.id === selectedId)) selectedId = null;
    }
    if (failureMessage) {
      error = failureMessage;
      authRequired = failureAuth;
      app.toast(failureMessage);
    } else if (succeeded > 0) {
      app.toast(reviewActionToast(targets, decision));
    }
    busy = false;
  }

  function bulk(decision: ReviewDecision): void {
    const targets = items.filter((item) => selected.has(item.id));
    if (targets.length === 0) return;
    if (decision === 'approve' && targets.some((item) => item.status === 'pending_delete')) {
      askConfirmDelete(targets);
      return;
    }
    void execute(targets, decision);
  }

  function reloadPage(): void {
    void onRefresh();
    error = '';
    authRequired = false;
  }

  function goLogin(): void {
    void goto(resolve('/login'));
  }
</script>

{#snippet detailPanel(item: ReviewItem, phone: boolean)}
  {@const title = titleOf(item)}
  <aside
    class="detail"
    class:pending={item.status === 'pending_delete'}
    class:phone
    aria-label="제안 미리보기"
  >
    <div class="detail-head">
      <div class="detail-title">
        <h3>{item.status === 'draft' ? '추가 제안' : '삭제 제안'}</h3>
        {#if item.status === 'pending_delete'}
          <StatusPill label="복구 불가 주의" tone="danger" />
        {/if}
      </div>
      <p class="detail-meta">{item.deckLabel} / {item.notetypeName}</p>
      {#if phone}
        <button
          type="button"
          class="close-preview"
          aria-label="미리보기 닫기"
          onclick={closePreview}
        >
          닫기
        </button>
      {/if}
    </div>
    {#if preview?.error}
      <p class="preview-error">{preview.error}</p>
    {:else if preview}
      {#key `${item.id}:${preview.mode}`}
        <div class="preview-card">
          <div class="preview-face">
            <span class="face-label">앞면</span>
            <div class="face-card">
              <CardView
                html={preview.front}
                mode={preview.mode}
                face="front"
                css={preview.css}
                {online}
              />
            </div>
          </div>
          <div class="preview-face back">
            <span class="face-label">뒷면</span>
            <div class="face-card">
              <CardView
                html={preview.back}
                mode={preview.mode}
                face="back"
                css={preview.css}
                {online}
              />
            </div>
          </div>
        </div>
      {/key}
    {/if}
    {#if item.tags.length > 0}
      <div class="tag-row">
        <span class="tag-icon" aria-hidden="true"><Icon name="tag" size={16} /></span>
        {#each item.tags as tag (tag)}
          <span class="tag">{tag}</span>
        {/each}
      </div>
    {/if}
    <div class="detail-bottom">
      <p class="hint">
        {item.status === 'draft'
          ? `추가를 승인하면 새 카드 ${item.cardCount}장이 학습에 포함됩니다.`
          : '삭제를 취소하면 이 노트가 학습에 다시 포함됩니다.'}
      </p>
      {#if !phone}
        <div class="detail-actions">
          {#if item.status === 'draft'}
            <Button
              variant="reject"
              disabled={!canAct}
              onclick={() => void execute([item], 'reject')}
              ariaLabel={`${title} 초안 삭제`}
            >
              초안 삭제
            </Button>
            <Button
              variant="primary"
              disabled={!canAct}
              onclick={() => void execute([item], 'approve')}
              ariaLabel={`${title} 추가 승인`}
            >
              <Icon name="check" size={16} /> 추가 승인
            </Button>
          {:else}
            <Button
              variant="secondary"
              disabled={!canAct}
              onclick={() => void execute([item], 'reject')}
              ariaLabel={`${title} 삭제 취소`}
            >
              삭제 취소
            </Button>
            <Button
              variant="danger"
              disabled={!canAct}
              onclick={() => askConfirmDelete([item])}
              ariaLabel={`${title} 삭제 확정`}
            >
              <Icon name="trash" size={16} /> 삭제 확정
            </Button>
          {/if}
        </div>
      {/if}
    </div>
  </aside>
{/snippet}

<section class="review-panel" class:is-phone={isPhone} aria-label="AI 검토">
  {#if isPhone}
    <div class="summary-pills" role="group" aria-label="검토 요약">
      <span class="summary-pill active">전체 {groups.total}</span>
      <span class="summary-pill">추가 {groups.draftCount}</span>
      <span class="summary-pill">삭제 {groups.pendingDeleteCount}</span>
    </div>
  {/if}

  {#if !online}
    <AlertBanner tone="warning" title="오프라인">
      {REVIEW_OFFLINE_MESSAGE}. 검토 목록은 이 기기의 로컬 사본에서 표시합니다.
    </AlertBanner>
  {/if}

  {#if error}
    <AlertBanner tone="alert" title="처리하지 못했습니다">
      {error}
      {#snippet action()}
        {#if authRequired}
          <Button variant="primary" onclick={goLogin}>다시 로그인</Button>
        {/if}
        <Button variant="secondary" onclick={reloadPage}>다시 시도</Button>
      {/snippet}
    </AlertBanner>
  {/if}

  {#if isPhone}
    {#if selectedItem}
      {@render detailPanel(selectedItem, true)}
    {/if}

    {#if orderedItems.length === 0}
      <div class="all-empty">
        <p>검토할 노트가 없습니다.</p>
        <p class="muted small">AI가 초안이나 삭제 제안을 보내면 여기에 표시됩니다.</p>
      </div>
    {:else}
      <ul class="mobile-card-list" aria-label="검토할 노트">
        {#each orderedItems as item (item.id)}
          {@const title = titleOf(item)}
          <li class="mobile-card" class:pending={item.status === 'pending_delete'}>
            <div class="mobile-card-head">
              <div class="mobile-badges">
                {#if item.status === 'draft'}
                  <StatusPill label="추가 제안" tone="active" />
                {:else}
                  <StatusPill label="삭제 제안" tone="danger" />
                  <StatusPill label="복구 불가 주의" tone="danger" />
                {/if}
              </div>
              <span class="mobile-meta">{item.deckLabel} / {item.notetypeName}</span>
            </div>
            <div class="mobile-preview">
              <strong>{title}</strong>
              <span>{item.subtitle || '\u00a0'}</span>
            </div>
            <button
              type="button"
              class="preview-link"
              aria-label={`${title} 앞뒤 미리보기`}
              onclick={() => selectItem(item.id)}
            >
              앞·뒤 렌더링 미리보기 <span aria-hidden="true">›</span>
            </button>
            <div class="mobile-actions">
              {#if item.status === 'draft'}
                <Button
                  variant="reject"
                  full
                  disabled={!canAct}
                  onclick={() => void execute([item], 'reject')}
                  ariaLabel={`${title} 초안 삭제`}
                >
                  초안 삭제
                </Button>
                <Button
                  variant="primary"
                  full
                  disabled={!canAct}
                  onclick={() => void execute([item], 'approve')}
                  ariaLabel={`${title} 추가 승인`}
                >
                  추가 승인
                </Button>
              {:else}
                <Button
                  variant="secondary"
                  full
                  disabled={!canAct}
                  onclick={() => void execute([item], 'reject')}
                  ariaLabel={`${title} 삭제 취소`}
                >
                  삭제 취소
                </Button>
                <Button
                  variant="danger"
                  full
                  disabled={!canAct}
                  onclick={() => askConfirmDelete([item])}
                  ariaLabel={`${title} 삭제 확정`}
                >
                  삭제 확정
                </Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    <div class="review-layout" class:has-detail={selectedItem !== null}>
      <div class="review-list">
        <div class="list-head">
          <label class="select-all">
            <Checkbox
              size={16}
              aria-label="전체 선택"
              checked={allSelected}
              indeterminate={someSelected}
              onchange={() => toggleAll(orderedItems)}
            />
            <span>전체 선택</span>
          </label>
          <span class="list-count">
            추가 {groups.draftCount} · 삭제 {groups.pendingDeleteCount}
          </span>
        </div>

        {#if orderedItems.length === 0}
          <div class="all-empty">
            <p>검토할 노트가 없습니다.</p>
            <p class="muted small">AI가 초안이나 삭제 제안을 보내면 여기에 표시됩니다.</p>
          </div>
        {:else}
          <ul class="review-cards" aria-label="검토할 노트">
            {#each orderedItems as item (item.id)}
              {@const title = titleOf(item)}
              <li class="review-card" class:selected={selectedId === item.id}>
                <label class="check">
                  <Checkbox
                    size={16}
                    aria-label={`${title} 선택`}
                    checked={selected.has(item.id)}
                    onchange={() => toggle(item.id)}
                  />
                  <span class="sr-only">선택</span>
                </label>
                <button
                  type="button"
                  class="card-select"
                  aria-label={`${title} 앞뒤 미리보기`}
                  aria-pressed={selectedId === item.id}
                  onclick={() => selectItem(item.id)}
                >
                  <span class="card-head">
                    <span class="card-title">{title}</span>
                    <span class="card-badge">
                      {#if item.status === 'draft'}
                        <StatusPill label="추가 제안" tone="active" />
                      {:else}
                        <StatusPill label="삭제 제안" tone="danger" />
                      {/if}
                    </span>
                  </span>
                  <span class="card-subtitle">{item.subtitle || '\u00a0'}</span>
                  <span class="card-meta">{item.deckLabel} · {item.notetypeName}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <p class="note-line">
          <Icon name="alert" size={14} />
          검토 중인 노트는 학습에 포함되지 않습니다.
        </p>
      </div>

      {#if selectedItem}
        {@render detailPanel(selectedItem, false)}
      {/if}
    </div>
  {/if}
</section>

{#if !isPhone && selectedCount > 0}
  <section class="review-bulk" aria-label="선택한 제안 일괄 처리">
    <div class="bulk-info">
      <strong>{selectedCount}개 선택됨</strong>
      <button type="button" class="link" onclick={() => selected.clear()}>선택 해제</button>
    </div>
    <div class="bulk-actions">
      <button type="button" class="bulk-reject" disabled={!canBulk} onclick={() => bulk('reject')}>
        일괄 거부
      </button>
      <button
        type="button"
        class="bulk-approve"
        disabled={!canBulk}
        onclick={() => bulk('approve')}
      >
        일괄 승인
      </button>
    </div>
  </section>
{/if}

<ConfirmDialog
  open={confirmItems.length > 0}
  title={confirmCopy.title}
  description={confirmCopy.message}
  confirmLabel="삭제 확정"
  tone="danger"
  {busy}
  onconfirm={runConfirm}
  oncancel={() => (confirmItems = [])}
/>

<style>
  .review-panel {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .summary-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .summary-pill {
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 8px;
    border: 1px solid var(--dims-line);
    border-radius: 999px;
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 500;
    line-height: 1.45;
    white-space: nowrap;
  }

  .summary-pill.active {
    border-color: var(--dims-border);
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .review-layout {
    display: grid;
    grid-template-columns: minmax(128px, 1fr);
    gap: var(--dims-space-3);
    align-items: start;
    min-width: 0;
  }

  .review-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .list-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-height: 24px;
    padding: 0 2px;
    min-width: 0;
  }

  .select-all {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-height: 24px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 500;
    cursor: pointer;
  }

  .list-count {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .review-cards {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .review-card {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-height: 104px;
    padding: 14px 16px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    box-sizing: border-box;
    min-width: 0;
  }

  .review-card.selected {
    border-color: var(--dims-ink-muted);
    background: var(--dims-active);
  }

  .review-card .check {
    display: inline-flex;
    align-items: center;
    padding-top: 3px;
    cursor: pointer;
  }

  .card-select {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 2px;
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .card-select:focus-visible {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: 2px;
  }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .card-title {
    color: var(--dims-ink);
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.35;
    word-break: break-word;
  }

  .card-badge {
    flex: 0 0 auto;
  }

  .card-subtitle {
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-14);
    line-height: var(--dims-leading-normal);
  }

  .card-meta {
    overflow: hidden;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: var(--dims-leading-normal);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note-line {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    padding: var(--dims-space-3);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    box-sizing: border-box;
    min-width: 0;
  }

  .detail.pending {
    border-color: var(--dims-border-danger);
  }

  .detail-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    min-width: 0;
  }

  .detail-title {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .detail-title h3 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-lg);
    font-weight: var(--dims-font-weight-bold);
    line-height: var(--dims-leading-snug);
    white-space: nowrap;
  }

  .detail-meta {
    margin: 0 0 0 auto;
    min-width: 0;
    overflow: hidden;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.45;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close-preview {
    flex: 0 0 auto;
    min-height: var(--dims-field-compact-h);
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-body);
    font: inherit;
    font-size: var(--dims-text-xs);
    cursor: pointer;
  }

  .preview-card {
    display: flex;
    flex-direction: column;
    padding: 20px var(--dims-space-3);
    border-radius: var(--dims-radius-card);
    background: var(--dims-tint);
    min-width: 0;
  }

  .preview-face {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 6px 0;
    min-width: 0;
  }

  .preview-face + .preview-face {
    margin-top: var(--dims-space-1);
    padding-top: 18px;
    border-top: 1px solid var(--dims-line);
  }

  .face-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.45;
  }

  .face-card {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .preview-error {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
  }

  .tag-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    margin-top: 2px;
  }

  .tag-icon {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .tag {
    display: inline-flex;
    align-items: center;
    min-height: 22px;
    padding: 0 var(--dims-space-1);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .detail-bottom {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-top: var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
  }

  .hint {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    line-height: var(--dims-leading-normal);
  }

  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
  }

  .detail-actions :global(.btn) {
    min-height: var(--dims-button-h);
  }

  .mobile-card-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .mobile-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    box-sizing: border-box;
    min-width: 0;
  }

  .mobile-card.pending {
    border-color: var(--dims-border-danger);
  }

  .mobile-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .mobile-badges {
    display: flex;
    align-items: center;
    flex: 0 0 auto;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }

  .mobile-meta {
    flex: 1 1 auto;
    min-width: 0;
    padding-top: 4px;
    overflow: hidden;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
    text-align: right;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-preview {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    min-width: 0;
  }

  .mobile-preview strong {
    overflow: hidden;
    color: var(--dims-ink);
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.35;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-preview span {
    overflow: hidden;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    line-height: 1.45;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview-link {
    position: relative;
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 20px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    cursor: pointer;
  }

  .preview-link:focus-visible {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: 2px;
  }

  .mobile-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-1);
  }

  .review-bulk {
    position: fixed;
    left: 50%;
    bottom: 24px;
    z-index: 45;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    width: max-content;
    min-width: min(440px, calc(100vw - 32px));
    max-width: calc(100vw - 32px);
    min-height: 56px;
    padding: 10px var(--dims-space-2);
    border-radius: 12px;
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    box-shadow: var(--dims-shadow-popover);
    transform: translateX(-50%);
    box-sizing: border-box;
  }

  .bulk-info {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    white-space: nowrap;
    font-size: var(--dims-text-sm);
  }

  .bulk-info strong {
    font-weight: var(--dims-font-weight-bold);
  }

  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: color-mix(in srgb, var(--dims-on-primary) 78%, transparent);
    font: inherit;
    font-size: var(--dims-text-xs);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .link:hover {
    color: var(--dims-on-primary);
  }

  .bulk-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
  }

  .bulk-actions button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--dims-radius);
    font: inherit;
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-semibold);
    white-space: nowrap;
    cursor: pointer;
  }

  .bulk-reject {
    background: var(--dims-surface-alert);
    color: var(--dims-danger);
  }

  .bulk-reject:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-surface-alert) 86%, var(--dims-danger));
  }

  .bulk-approve {
    background: transparent;
    color: var(--dims-on-primary);
  }

  .bulk-approve:hover:not(:disabled) {
    background: color-mix(in srgb, var(--dims-on-primary) 12%, transparent);
  }

  .bulk-actions button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .all-empty {
    padding: var(--dims-space-3) var(--dims-space-2);
    border: 1px dashed var(--dims-border);
    border-radius: var(--dims-radius-card);
    text-align: center;
  }

  .all-empty p {
    margin: 0 0 4px;
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .small {
    margin: 0;
    font-size: var(--dims-text-xs);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  @media (min-width: 1024px) {
    .review-layout.has-detail {
      grid-template-columns: 344px minmax(0, 1fr);
    }

    .detail {
      position: sticky;
      top: 16px;
    }
  }
</style>
