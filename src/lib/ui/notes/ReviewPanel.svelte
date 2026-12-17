<script lang="ts">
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
  import { formatDateTime } from '../format.js';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import CardView from '../components/CardView.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import StatusPill from '../components/StatusPill.svelte';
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

  let items = $derived(buildReviewItems({ notes, cards, tags, decks, types }));
  let groups = $derived(groupReviewItems(items));
  let selectedItem = $derived(items.find((item) => item.id === selectedId) ?? null);
  let canAct = $derived(canRunReviewAction({ online, busy, count: 1 }));
  let canBulk = $derived(canRunReviewAction({ online, busy, count: selected.size }));
  let confirmCopy = $derived(
    confirmItems.length > 0 ? reviewDeleteConfirmCopy(confirmItems) : { title: '', message: '' }
  );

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

  $effect(() => {
    if (!online) busy = false;
  });

  function toggle(id: string): void {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }

  function toggleAll(rows: readonly ReviewItem[]): void {
    const allSelected = rows.every((row) => selected.has(row.id));
    for (const row of rows) {
      if (allSelected) selected.delete(row.id);
      else selected.add(row.id);
    }
  }

  function selectItem(id: string): void {
    selectedId = selectedId === id ? null : id;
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

{#snippet itemRow(item: ReviewItem)}
  <li class="review-row" class:selected={selected.has(item.id)}>
    <div class="row-main">
      <label class="check">
        <input
          type="checkbox"
          aria-label={`${item.sortText || '(빈 노트)'} 선택`}
          checked={selected.has(item.id)}
          onchange={() => toggle(item.id)}
        />
        <span class="sr-only">선택</span>
      </label>
      <div class="row-text">
        <div class="row-title">
          <strong>{item.sortText || '(빈 노트)'}</strong>
          {#if item.status === 'draft'}
            <StatusPill label="추가 제안" tone="active" />
          {:else}
            <StatusPill label="삭제 제안" tone="danger" />
            <StatusPill label="복구 불가 주의" tone="danger" />
          {/if}
        </div>
        <div class="row-meta">
          <span>{item.notetypeName}</span>
          <span>{item.deckLabel}</span>
          <span>생성 출처 {item.sourceLabel}</span>
          <span>{formatDateTime(item.createdAt)}</span>
          <span>카드 {item.cardCount}장</span>
        </div>
      </div>
    </div>
    <div class="row-actions">
      <Button
        variant="secondary"
        onclick={() => selectItem(item.id)}
        ariaLabel={`${item.sortText || '(빈 노트)'} 앞뒤 미리보기`}
      >
        앞뒤 미리보기
      </Button>
      {#if item.status === 'draft'}
        <Button
          variant="reject"
          disabled={!canAct}
          onclick={() => void execute([item], 'reject')}
          ariaLabel={`${item.sortText || '(빈 노트)'} 초안 삭제`}
        >
          초안 삭제
        </Button>
        <Button
          variant="primary"
          disabled={!canAct}
          onclick={() => void execute([item], 'approve')}
          ariaLabel={`${item.sortText || '(빈 노트)'} 추가 승인`}
        >
          추가 승인
        </Button>
      {:else}
        <Button
          variant="secondary"
          disabled={!canAct}
          onclick={() => void execute([item], 'reject')}
          ariaLabel={`${item.sortText || '(빈 노트)'} 삭제 취소`}
        >
          삭제 취소
        </Button>
        <Button
          variant="danger"
          disabled={!canAct}
          onclick={() => askConfirmDelete([item])}
          ariaLabel={`${item.sortText || '(빈 노트)'} 삭제 확정`}
        >
          삭제 확정
        </Button>
      {/if}
    </div>
  </li>
{/snippet}

<section class="review-panel" aria-label="AI 검토">
  <div class="review-top">
    <p class="note-line">검토 중인 노트는 학습에 포함되지 않습니다.</p>
    <div class="summary-pills">
      <span class="summary-pill">전체 {groups.total}</span>
      <span class="summary-pill">추가 {groups.draftCount}</span>
      <span class="summary-pill">삭제 {groups.pendingDeleteCount}</span>
    </div>
  </div>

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

  {#if selected.size > 0}
    <section class="bulk-bar" aria-label="선택한 제안 일괄 처리">
      <div class="bulk-info">
        <strong>{selected.size}개 선택됨</strong>
        <button type="button" class="link" onclick={() => selected.clear()}>선택 해제</button>
      </div>
      <div class="bulk-actions">
        <Button variant="reject" disabled={!canBulk} onclick={() => bulk('reject')}>
          일괄 거부
        </Button>
        <Button variant="primary" disabled={!canBulk} onclick={() => bulk('approve')}>
          일괄 승인
        </Button>
      </div>
    </section>
  {/if}

  <div class="review-layout" class:has-detail={selectedItem !== null}>
    <div class="review-list">
      <section class="review-section" aria-label="추가 제안">
        <div class="section-head">
          <h3>추가 제안 <span class="count">{groups.drafts.length}</span></h3>
          {#if groups.drafts.length > 0}
            <label class="select-all">
              <input
                type="checkbox"
                aria-label="추가 제안 전체 선택"
                checked={groups.drafts.length > 0 &&
                  groups.drafts.every((item) => selected.has(item.id))}
                onchange={() => toggleAll(groups.drafts)}
              />
              <span>전체 선택</span>
            </label>
          {/if}
        </div>
        {#if groups.drafts.length === 0}
          <p class="empty-line">승인 대기 중인 초안이 없습니다.</p>
        {:else}
          <ul class="review-rows">
            {#each groups.drafts as item (item.id)}
              {@render itemRow(item)}
            {/each}
          </ul>
        {/if}
      </section>

      <section class="review-section" aria-label="삭제 제안">
        <div class="section-head">
          <h3>
            삭제 제안 <span class="count">{groups.pendingDeletes.length}</span>
            <StatusPill label="복구 불가 주의" tone="danger" />
          </h3>
          {#if groups.pendingDeletes.length > 0}
            <label class="select-all">
              <input
                type="checkbox"
                aria-label="삭제 제안 전체 선택"
                checked={groups.pendingDeletes.length > 0 &&
                  groups.pendingDeletes.every((item) => selected.has(item.id))}
                onchange={() => toggleAll(groups.pendingDeletes)}
              />
              <span>전체 선택</span>
            </label>
          {/if}
        </div>
        {#if groups.pendingDeletes.length === 0}
          <p class="empty-line">삭제 대기 중인 노트가 없습니다.</p>
        {:else}
          <ul class="review-rows">
            {#each groups.pendingDeletes as item (item.id)}
              {@render itemRow(item)}
            {/each}
          </ul>
        {/if}
      </section>

      {#if groups.total === 0}
        <div class="all-empty">
          <p>검토할 노트가 없습니다.</p>
          <p class="muted small">AI가 초안이나 삭제 제안을 보내면 여기에 표시됩니다.</p>
        </div>
      {/if}
    </div>

    {#if selectedItem}
      <aside class="detail" aria-label="제안 미리보기">
        <div class="detail-head">
          <div>
            <h3>{selectedItem.status === 'draft' ? '추가 제안' : '삭제 제안'}</h3>
            <p class="muted small">
              {selectedItem.deckLabel} / {selectedItem.notetypeName}
            </p>
          </div>
          <button
            type="button"
            class="icon-button"
            aria-label="미리보기 닫기"
            onclick={() => (selectedId = null)}
          >
            닫기
          </button>
        </div>
        {#if selectedItem.status === 'pending_delete'}
          <StatusPill label="복구 불가 주의" tone="danger" />
        {/if}
        {#if preview?.error}
          <p class="preview-error">{preview.error}</p>
        {:else if preview}
          {#key `${selectedItem.id}:${preview.mode}`}
            <div class="preview-faces">
              <div class="face">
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
              <div class="face">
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
        {#if selectedItem.tags.length > 0}
          <div class="tag-row">
            {#each selectedItem.tags as tag (tag)}
              <span class="tag">{tag}</span>
            {/each}
          </div>
        {/if}
        <p class="hint">
          {selectedItem.status === 'draft'
            ? `추가를 승인하면 새 카드 ${selectedItem.cardCount}장이 학습에 포함됩니다.`
            : '삭제를 취소하면 이 노트가 학습에 다시 포함됩니다.'}
        </p>
      </aside>
    {/if}
  </div>
</section>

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

  .review-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .note-line {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .summary-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .summary-pill {
    display: inline-flex;
    align-items: center;
    min-height: 26px;
    padding: 0 10px;
    border: 1px solid var(--dims-border);
    border-radius: 999px;
    background: var(--dims-paper);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .bulk-bar {
    position: sticky;
    bottom: 12px;
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
    padding: 10px 12px;
    border: 1px solid var(--dims-ink);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
  }

  .bulk-info {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
  }

  .bulk-actions {
    display: flex;
    gap: var(--dims-space-1);
  }

  .link {
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font: inherit;
    font-size: var(--dims-text-xs);
    text-decoration: underline;
    cursor: pointer;
    padding: 4px;
  }

  .review-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--dims-space-2);
    align-items: start;
    min-width: 0;
  }

  .review-list {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    min-width: 0;
  }

  .review-section {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    min-width: 0;
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .section-head h3 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--dims-text-md);
  }

  .count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .select-all {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    cursor: pointer;
  }

  .review-rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .review-row {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    padding: 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
    min-width: 0;
  }

  .review-row.selected {
    border-color: var(--dims-ink);
    background: var(--dims-active);
  }

  .row-main {
    display: flex;
    align-items: flex-start;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .check {
    display: inline-flex;
    align-items: center;
    padding-top: 2px;
    cursor: pointer;
  }

  .check input {
    width: 18px;
    height: 18px;
  }

  .row-text {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .row-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .row-title strong {
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
    word-break: break-word;
  }

  .row-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .row-meta span + span::before {
    content: '·';
    margin-right: 10px;
    color: var(--dims-border-strong);
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
  }

  .empty-line {
    margin: 0;
    padding: var(--dims-space-2) 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .all-empty {
    padding: var(--dims-space-3) var(--dims-space-2);
    border: 1px dashed var(--dims-border);
    border-radius: var(--dims-radius);
    text-align: center;
  }

  .all-empty p {
    margin: 0 0 4px;
  }

  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    min-width: 0;
  }

  .detail-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .detail-head h3 {
    margin: 0 0 2px;
    font-size: var(--dims-text-md);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .small {
    margin: 0;
    font-size: var(--dims-text-xs);
  }

  .icon-button {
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

  .preview-faces {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .face {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .face-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .face-card {
    padding: var(--dims-space-1);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
    overflow-wrap: anywhere;
  }

  .preview-error {
    margin: 0;
    color: var(--dims-danger);
    font-size: var(--dims-text-sm);
  }

  .tag-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .tag {
    padding: 2px var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-xs);
  }

  .hint {
    margin: 0;
    color: var(--dims-ink-muted);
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
      grid-template-columns: minmax(0, 1fr) minmax(320px, 400px);
    }

    .detail {
      position: sticky;
      top: 16px;
    }
  }

  @media (max-width: 767px) {
    .review-layout.has-detail .detail {
      order: -1;
    }
  }

  :global(html[data-device='phone']) .review-layout.has-detail .detail {
    order: -1;
  }
</style>
