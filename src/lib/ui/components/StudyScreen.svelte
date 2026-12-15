<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';

  import { Rating } from 'ts-fsrs';
  import CardView from './CardView.svelte';
  import RatingBar from './RatingBar.svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import StatusBar from './StatusBar.svelte';
  import StudyCompletion from './StudyCompletion.svelte';
  import StudyHelpDialog from './StudyHelpDialog.svelte';
  import TypedAnswerBox from './TypedAnswerBox.svelte';
  import NoteEditor from '../notes/NoteEditor.svelte';
  import { studyState, type StudyTarget } from '../state/study.svelte.js';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';
  import { resolveStudyKey } from '../shortcuts.js';
  import { isBuiltinNoteTypeId } from '#lib/core/notetype/index.js';
  import { typedDiffRuns, type TypeDiffRun } from '#lib/core/render/typediff.js';
  import { formatInterval } from '../format.js';

  let { target }: { target: StudyTarget } = $props();

  let helpOpen = $state(false);
  let editOpen = $state(false);
  let sheet = $state(false);
  let inputUnlocked = $state(false);
  let typedRuns = $state<TypeDiffRun[]>([]);
  let moreElement = $state<HTMLDetailsElement>();
  let lastKey = '';
  let lastEditRequest = 0;
  let completionTimer: ReturnType<typeof setTimeout> | null = null;

  function clearCompletionTimer(): void {
    if (completionTimer !== null) {
      clearTimeout(completionTimer);
      completionTimer = null;
    }
  }

  const targetKey = $derived(
    target.type === 'deck' ? `deck:${target.deckId}` : `group:${target.name}`
  );

  $effect(() => {
    if (targetKey === lastKey) return;
    lastKey = targetKey;
    studyState.start(target);
  });

  // The typed diff belongs to one card: drop it whenever the shown card changes
  // (bury, suspend, undo, edit), not only after a rating.
  $effect(() => {
    void studyState.current?.card.id;
    typedRuns = [];
  });

  onMount(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(max-width: 767px)');
    const update = () => (sheet = media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });

  // Completion waiting text is recalculated when the earliest learning card
  // becomes due. Only UI code reads the wall clock; queue code still takes now.
  $effect(() => {
    const dueAt = studyState.finished ? studyState.futureDueAt : null;
    clearCompletionTimer();
    if (dueAt === null) return;
    const schedule = () => {
      const remaining = dueAt - Date.now();
      if (remaining > 0) {
        completionTimer = setTimeout(schedule, remaining);
        return;
      }
      completionTimer = null;
      void studyState.reload();
    };
    schedule();
    return clearCompletionTimer;
  });

  onDestroy(() => {
    clearCompletionTimer();
    studyState.stop();
  });

  $effect(() => {
    const request = studyState.editRequest;
    if (request === lastEditRequest) return;
    lastEditRequest = request;
    openEdit();
  });

  function openEdit(): void {
    if (!studyState.current) return;
    if (moreElement) moreElement.open = false;
    editOpen = true;
  }

  async function closeEdit(): Promise<void> {
    editOpen = false;
    await studyState.refreshCurrent();
    if (studyState.revealed && studyState.current?.note.notetype === 'type') {
      typedRuns = typedDiffRuns(studyState.typed, studyState.current.note.fields.answer ?? '');
    }
  }

  function reveal(): void {
    if (editOpen) return;
    studyState.reveal();
    inputUnlocked = false;
    window.setTimeout(() => (inputUnlocked = true), 300);
    if (studyState.current?.note.notetype === 'type') {
      typedRuns = typedDiffRuns(studyState.typed, studyState.current.note.fields.answer ?? '');
    }
  }

  async function rate(rating: Rating): Promise<void> {
    if (editOpen) return;
    await studyState.rate(rating);
    typedRuns = [];
  }

  function menuAction(action: () => void | Promise<void>): void {
    void action();
  }

  function openHelp(): void {
    if (moreElement) moreElement.open = false;
    helpOpen = true;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (editOpen) return;
    if (!studyState.current && !studyState.finished) return;
    const element = event.target as HTMLElement | null;
    if (element?.closest('button, a, summary, select, textarea')) return;
    const inputFocused =
      element?.tagName === 'INPUT' ||
      element?.tagName === 'TEXTAREA' ||
      element?.isContentEditable === true;
    const action = resolveStudyKey(event, {
      revealed: studyState.revealed,
      inputFocused,
      msSinceReveal: studyState.msSinceReveal(),
      dialogOpen: helpOpen || editOpen
    });
    if (!action) return;
    event.preventDefault();

    switch (action) {
      case 'reveal':
        reveal();
        break;
      case 'again':
        void rate(Rating.Again);
        break;
      case 'hard':
        void rate(Rating.Hard);
        break;
      case 'good':
        void rate(Rating.Good);
        break;
      case 'easy':
        void rate(Rating.Easy);
        break;
      case 'undo':
        void studyState.undo();
        break;
      case 'edit':
        openEdit();
        break;
      case 'bury-card':
        void studyState.buryCard();
        break;
      case 'bury-note':
        void studyState.buryNote();
        break;
      case 'suspend':
        void studyState.suspendCurrent();
        break;
    }
  }

  const notetype = $derived(studyState.current?.note.notetype ?? '');
  const isType = $derived(notetype === 'type');
  const isCloze = $derived(notetype === 'cloze');
  const isBuiltin = $derived(notetype !== '' && isBuiltinNoteTypeId(notetype));

  const remainingTotal = $derived(
    studyState.remaining.new + studyState.remaining.learning + studyState.remaining.review
  );

  const typedCorrect = $derived.by(() => {
    const current = studyState.current;
    if (!current || !studyState.diff) return false;
    return (
      studyState.typed.trim() === (current.note.fields.answer ?? '').trim() &&
      studyState.diff.bad === 0 &&
      studyState.diff.missed === 0
    );
  });

  // Cloze cards render the hidden token as a literal `[...]` text; wrap it in
  // the sanitizer-allowed `.cloze` span only so card-base can draw the blank box.
  // CardView still sanitizes this string before it reaches the document.
  const clozeFrontHtml = $derived.by(() => {
    const html = studyState.current?.frontHtml ?? '';
    if (!isCloze) return html;
    return html.replace(/\[\.\.\.\]/g, '<span class="cloze">[···]</span>');
  });

  const intervalLabel = $derived(
    studyState.current?.intervals
      .map((item) => `${item.rating}:${formatInterval(item.intervalMs)}`)
      .join(' ') ?? ''
  );

  const completionTitle = $derived(
    studyState.futureDueAt ? '지금 복습할 카드를 모두 마쳤습니다' : '오늘 학습 끝'
  );

  const completionBody = $derived.by(() => {
    if (studyState.futureDueAt) {
      return `${formatInterval(studyState.futureDueAt - Date.now())} 뒤에 카드 ${studyState.futureCount}장을 다시 학습할 수 있습니다.`;
    }
    return studyState.deckName
      ? `${studyState.deckName} 덱의 오늘 학습을 마쳤습니다.`
      : '예정된 카드가 없습니다.';
  });
</script>

<svelte:head>
  <title>{studyState.targetName || '학습'} · Dims</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div
  class="study-shell"
  data-intervals={intervalLabel}
  aria-hidden={editOpen ? 'true' : undefined}
  inert={editOpen}
>
  <header class="study-header">
    <div class="header-left">
      <button
        type="button"
        class="exit"
        aria-label="나가기"
        onclick={() => goto(resolve('/(local)'))}
      >
        <Icon name="back" size={20} /><span class="exit-label">나가기</span>
      </button>
      <span class="header-divider" aria-hidden="true"></span>
      <nav class="breadcrumb" aria-label="학습 위치">
        <span class="crumb-folder"><Icon name="folder" size={18} /></span>
        {#if studyState.groupName}
          <span class="crumb-group">{studyState.groupName}</span>
          <span class="crumb-chevron"><Icon name="chevronRight" size={15} /></span>
          <strong class="crumb-deck">{studyState.deckName}</strong>
        {:else}
          <strong class="crumb-deck">
            {studyState.deckName || studyState.targetName || '학습'}
          </strong>
        {/if}
      </nav>
    </div>
    <div class="header-actions">
      <div class="sync-status"><StatusBar compact /></div>
      {#if studyState.current}
        <button
          type="button"
          class="edit-button"
          aria-label="편집"
          title="노트 편집 (E)"
          onclick={openEdit}
        >
          <Icon name="pencil" size={18} /><span class="edit-label">편집</span>
        </button>
      {/if}
      <details class="more" bind:this={moreElement}>
        <summary aria-label="더보기"><Icon name="more" size={20} /></summary>
        <div class="menu-pop">
          <button type="button" onclick={() => menuAction(() => studyState.undo())}>
            <Icon name="undo" size={16} /> 되돌리기
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" onclick={() => menuAction(() => studyState.buryCard())}>
            <Icon name="bury" size={16} /> 카드 매장
          </button>
          <button type="button" onclick={() => menuAction(() => studyState.buryNote())}>
            <Icon name="notes" size={16} /> 노트 매장
          </button>
          <button type="button" onclick={() => menuAction(() => studyState.suspendCurrent())}>
            <Icon name="suspend" size={16} /> 보류
          </button>
          <div class="menu-sep" role="separator"></div>
          <button type="button" onclick={openHelp}>
            <Icon name="help" size={16} /> 평가 도움말
          </button>
        </div>
      </details>
    </div>
  </header>

  <main class="study-main">
    {#if studyState.loading && !studyState.current}
      <div class="dims-card card-skeleton skeleton" aria-hidden="true"></div>
    {:else if studyState.error}
      <div class="state-card">
        <h2>학습을 시작하지 못했습니다</h2>
        <p class="muted">{studyState.error}</p>
        <Button variant="primary" onclick={() => void studyState.reload()}>다시 시도</Button>
      </div>
    {:else if studyState.finished}
      <StudyCompletion
        title={completionTitle}
        body={completionBody}
        stats={studyState.today}
        newPerDay={studyState.newPerDay}
        reviewsPerDay={studyState.reviewsPerDay}
        showLimit={!studyState.futureDueAt}
        limitMessage={studyState.limitMessage}
        onhome={() => goto(resolve('/(local)'))}
      />
    {:else if studyState.current}
      <div class="remaining-row" aria-label="남은 카드">
        <span class="remaining-total">
          <Icon name="layers" size={18} /> 남은 카드 <strong>{remainingTotal}장</strong>
        </span>
        <div class="remaining-counts">
          <span class="rem new">
            <i class="dot" aria-hidden="true"></i>신규 <strong>{studyState.remaining.new}</strong>
          </span>
          <span class="rem learning">
            <i class="dot" aria-hidden="true"></i>학습 중
            <strong>{studyState.remaining.learning}</strong>
          </span>
          <span class="rem review">
            <i class="dot" aria-hidden="true"></i>복습
            <strong>{studyState.remaining.review}</strong>
          </span>
        </div>
      </div>

      <section class="card-column">
        <div
          class="card-area"
          class:revealed={studyState.revealed}
          role="group"
          aria-label="학습 카드 (탭하면 정답 보기)"
          onpointerup={(event) => {
            const targetElement = event.target as HTMLElement | null;
            if (targetElement?.closest('input, button, a, form')) return;
            if (!studyState.revealed) reveal();
          }}
        >
          <!-- A shadow root cannot be removed, so re-create the host when the mode changes. -->
          {#key studyState.current.mode}
            {#if !studyState.revealed}
              {#if isType}
                <div class="type-card-face">
                  <span class="mode-chip">입력형</span>
                  <CardView
                    html={studyState.current.frontHtml}
                    mode={studyState.current.mode}
                    face="front"
                    css={studyState.current.css}
                    db={getRuntime().db}
                    online={app.online}
                  />
                  <form
                    class="typed-form"
                    onsubmit={(event) => {
                      event.preventDefault();
                      reveal();
                    }}
                    onpointerup={(event) => event.stopPropagation()}
                  >
                    <input
                      class="typed-input"
                      aria-label="답 입력"
                      bind:value={studyState.typed}
                      autocomplete="off"
                      inputmode="text"
                    />
                  </form>
                  <p class="typed-hint">Enter를 누르면 정답을 확인할 수 있습니다.</p>
                </div>
              {:else if isCloze}
                <div class="cloze-face">
                  <span class="mode-chip">빈칸 채우기</span>
                  <CardView
                    html={clozeFrontHtml}
                    mode={studyState.current.mode}
                    face="front"
                    css={studyState.current.css}
                    db={getRuntime().db}
                    online={app.online}
                  />
                </div>
              {:else}
                <CardView
                  html={studyState.current.frontHtml}
                  mode={studyState.current.mode}
                  face="front"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              {/if}
            {:else if isType}
              <div class="type-card-face revealed">
                <span class="mode-chip">입력형</span>
                <CardView
                  html={studyState.current.frontHtml}
                  mode={studyState.current.mode}
                  face="front"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
                <TypedAnswerBox runs={typedRuns} correct={typedCorrect} />
                <div class="card-divider"></div>
                <span class="answer-label">정답</span>
                <CardView
                  html={studyState.current.backHtml}
                  mode={studyState.current.mode}
                  face="back"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              </div>
            {:else if isCloze}
              <div class="cloze-face revealed">
                <span class="mode-chip">빈칸 채우기</span>
                <CardView
                  html={studyState.current.backHtml}
                  mode={studyState.current.mode}
                  face="back"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              </div>
            {:else if isBuiltin && studyState.current.mode === 'blocks'}
              <div class="builtin-reveal">
                <CardView
                  html={studyState.current.frontHtml}
                  mode={studyState.current.mode}
                  face="front"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
                <div class="card-divider"></div>
                <CardView
                  html={studyState.current.backHtml}
                  mode={studyState.current.mode}
                  face="back"
                  css={studyState.current.css}
                  db={getRuntime().db}
                  online={app.online}
                />
              </div>
            {:else}
              <CardView
                html={studyState.current.backHtml}
                mode={studyState.current.mode}
                face="back"
                css={studyState.current.css}
                db={getRuntime().db}
                online={app.online}
              />
            {/if}
          {/key}
        </div>
      </section>

      <section class="controls" aria-label="학습 조작">
        {#if !studyState.revealed}
          <button type="button" class="reveal-button" aria-label="정답 보기" onclick={reveal}>
            <span>정답 보기</span>
            <span class="key-hint" aria-hidden="true">{isType ? 'Enter' : 'Space'}</span>
          </button>
        {:else}
          <div class="rating-controls">
            <RatingBar
              intervals={studyState.current.intervals}
              disabled={!inputUnlocked || studyState.loading}
              onrate={(rating) => void rate(rating)}
            />
            <button type="button" class="help-link" onclick={openHelp}>
              <Icon name="help" size={15} /> 평가 도움말
            </button>
          </div>
        {/if}
      </section>
    {/if}
  </main>
</div>

<StudyHelpDialog open={helpOpen} onclose={() => (helpOpen = false)} />

{#if editOpen && studyState.current}
  {#key studyState.current.note.id}
    <NoteEditor
      noteId={studyState.current.note.id}
      mode="study"
      {sheet}
      onClose={() => void closeEdit()}
    />
  {/key}
{/if}

<style>
  .study-shell {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    background: var(--dims-canvas);
  }

  .study-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    min-height: 80px;
    padding: 0 var(--dims-space-5);
    border-bottom: 1px solid var(--dims-line);
    background: var(--dims-canvas);
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    min-width: 0;
    flex: 1;
  }

  .exit {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: var(--dims-button-h);
    padding: 0.5rem;
    border: 0;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink);
    font-size: 0.9375rem;
    font-weight: 500;
    white-space: nowrap;
  }

  .exit:hover {
    background: var(--dims-soft);
  }

  .header-divider {
    width: 1px;
    height: 24px;
    background: var(--dims-line);
  }

  .breadcrumb {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    color: var(--dims-body);
    font-size: 0.9375rem;
  }

  .crumb-folder {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .crumb-chevron {
    display: inline-flex;
    color: var(--dims-ink-muted);
  }

  .crumb-group {
    white-space: nowrap;
    color: var(--dims-body);
  }

  .crumb-deck {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--dims-ink);
    font-weight: 650;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex: 0 0 auto;
  }

  .sync-status {
    display: flex;
    align-items: center;
  }

  .sync-status :global(.status) {
    width: auto;
    min-height: 32px;
    padding: 0 0.375rem;
    font-size: var(--dims-text-sm);
  }

  .sync-status :global(.status.review) {
    color: var(--dims-ink-muted);
  }

  .sync-status :global(.status.review svg) {
    color: var(--dims-review);
  }

  .edit-button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: var(--dims-button-h);
    padding: 0 0.75rem;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    white-space: nowrap;
  }

  .edit-button:hover {
    background: var(--dims-soft);
  }

  .more {
    position: relative;
  }

  .more summary {
    list-style: none;
    display: grid;
    place-items: center;
    width: var(--dims-button-h);
    height: var(--dims-button-h);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    cursor: pointer;
    color: var(--dims-ink);
  }

  .more summary::-webkit-details-marker {
    display: none;
  }

  .more summary:hover {
    background: var(--dims-soft);
  }

  .menu-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    min-width: 194px;
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: 0.75rem;
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .menu-pop button {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    text-align: left;
    padding: 0.625rem 0.75rem;
    border-radius: var(--dims-radius-sm);
    font-size: 0.9375rem;
    line-height: 1.4;
    white-space: nowrap;
  }

  .menu-pop button :global(svg) {
    color: var(--dims-ink-muted);
    flex: 0 0 auto;
  }

  .menu-pop button:hover {
    background: var(--dims-soft);
  }

  .menu-sep {
    height: 1px;
    margin: 4px 0;
    background: var(--dims-line);
  }

  .study-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    width: min(808px, 100%);
    margin: 0 auto;
    padding: 2.625rem 0 2rem;
    min-width: 0;
  }

  .remaining-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 38px;
    width: 100%;
  }

  .remaining-total {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .remaining-total :global(svg) {
    color: var(--dims-ink-muted);
  }

  .remaining-total strong {
    color: var(--dims-ink);
    font-weight: 700;
  }

  .remaining-counts {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .rem {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    color: var(--dims-ink-muted);
  }

  .rem strong {
    font-weight: 700;
  }

  .rem.new strong {
    color: var(--dims-ink);
  }

  .rem.learning strong {
    color: var(--dims-learning);
  }

  .rem.review strong {
    color: var(--dims-review);
  }

  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .rem.new .dot {
    background: var(--dims-ink);
  }

  .rem.learning .dot {
    background: var(--dims-learning);
  }

  .rem.review .dot {
    background: var(--dims-review);
  }

  .card-column {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    min-width: 0;
  }

  .card-area {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 1rem;
    min-height: 15rem;
    padding: 3rem;
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
    cursor: pointer;
  }

  .card-area.revealed {
    cursor: default;
  }

  .type-card-face,
  .cloze-face,
  .builtin-reveal {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1rem;
    width: 100%;
    min-width: 0;
  }

  .builtin-reveal {
    gap: 1.25rem;
  }

  .mode-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.625rem;
    border-radius: var(--dims-radius-sm);
    background: var(--dims-soft);
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    line-height: 1.35;
  }

  .typed-form {
    width: min(504px, 100%);
  }

  .typed-input {
    width: 100%;
    height: 64px;
    padding: 0 1rem;
    border: 1px solid var(--dims-ink);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    text-align: center;
    font-size: 1.125rem;
    outline: none;
  }

  .typed-input:focus-visible {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .typed-hint {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    text-align: center;
  }

  .card-divider {
    width: 100%;
    height: 1px;
    background: var(--dims-line);
  }

  .answer-label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .cloze-face :global(.card-host[data-card-mode='blocks'][data-card-face='back'] p:first-child) {
    font-size: 1.375rem;
    font-weight: 600;
    line-height: 1.55;
  }

  .controls {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    margin-top: 0.5rem;
    padding: 0;
    background: transparent;
    border: 0;
  }

  .reveal-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    width: 240px;
    max-width: 100%;
    min-height: 48px;
    padding: 0 1rem;
    border: 1px solid transparent;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: 0.9375rem;
    font-weight: 600;
  }

  .reveal-button:hover {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .key-hint {
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    padding: 0 0.5rem;
    border-radius: 0.25rem;
    background: color-mix(in srgb, var(--dims-on-primary) 18%, transparent);
    color: var(--dims-on-primary);
    font-size: 0.6875rem;
    font-weight: 500;
  }

  .rating-controls {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
  }

  .help-link {
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    padding: 0.5rem 0.25rem;
    white-space: nowrap;
  }

  .help-link:hover {
    color: var(--dims-ink);
  }

  .state-card {
    margin: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-2);
    text-align: center;
    padding: var(--dims-space-5) var(--dims-space-2);
  }

  .card-skeleton {
    min-height: 320px;
    margin: auto;
    width: 100%;
  }

  @media (max-width: 767px), (orientation: landscape) and (max-height: 500px) {
    .study-header {
      min-height: 56px;
      padding: 0 var(--dims-space-1);
      padding-top: env(safe-area-inset-top);
    }

    .header-left {
      gap: 0.25rem;
    }

    .exit {
      min-width: 44px;
      min-height: 44px;
      justify-content: center;
      padding: 0.5rem;
    }

    .exit-label,
    .header-divider,
    .sync-status,
    .crumb-folder,
    .crumb-chevron,
    .crumb-group {
      display: none;
    }

    .breadcrumb {
      gap: 0.25rem;
      font-size: 0.9375rem;
    }

    .header-actions {
      gap: 0.25rem;
    }

    .edit-button {
      width: 44px;
      min-height: 44px;
      justify-content: center;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--dims-ink-muted);
    }

    .edit-label {
      display: none;
    }

    .more summary {
      width: 44px;
      height: 44px;
      border: 0;
      background: transparent;
      color: var(--dims-ink-muted);
    }

    .menu-pop {
      top: calc(100% + 2px);
      min-width: 194px;
    }

    .study-main {
      width: 100%;
      padding: var(--dims-space-2) var(--dims-space-2) 0;
      gap: 0.75rem;
    }

    .remaining-row {
      gap: 0.5rem;
      min-height: 32px;
      font-size: var(--dims-text-xs);
    }

    .remaining-total {
      font-size: var(--dims-text-xs);
      gap: 0.375rem;
    }

    .remaining-counts {
      gap: 0.75rem;
      font-size: var(--dims-text-xs);
    }

    .rem {
      gap: 0.25rem;
    }

    .card-column {
      flex: 1;
    }

    .card-area {
      flex: 1;
      min-height: 200px;
      padding: var(--dims-space-3) var(--dims-space-2);
      overflow: auto;
    }

    .typed-input {
      height: 56px;
    }

    .reveal-button {
      width: 100%;
      min-height: 52px;
    }

    .controls {
      position: sticky;
      bottom: 0;
      z-index: 10;
      margin-top: 0;
      padding: var(--dims-space-1) 0 calc(var(--dims-space-2) + env(safe-area-inset-bottom));
      background: var(--dims-canvas);
    }

    .help-link {
      display: none;
    }
  }

  /* Phone landscape: card left, controls right, 2×2 ratings (H P03). */
  @media (orientation: landscape) and (max-height: 500px) {
    .study-header {
      padding: 0 2.5rem;
      padding-top: env(safe-area-inset-top);
    }

    .study-main {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 212px;
      grid-template-rows: auto minmax(0, 1fr);
      column-gap: 1.5rem;
      row-gap: 0.5rem;
      width: 100%;
      max-width: none;
      padding: 0.75rem 3rem 1rem;
      min-height: 0;
    }

    .remaining-row {
      grid-column: 1;
      grid-row: 1;
    }

    .card-column {
      grid-column: 1;
      grid-row: 2;
      flex: none;
      gap: 0;
      min-height: 0;
    }

    .card-area {
      flex: 1;
      min-height: 0;
      padding: var(--dims-space-2);
    }

    .controls {
      grid-column: 2;
      grid-row: 2;
      align-self: center;
      justify-content: center;
      position: static;
      width: 212px;
      margin-top: 0;
      padding: 0;
      background: transparent;
    }

    .reveal-button {
      min-height: 60px;
    }

    .remaining-row {
      font-size: var(--dims-text-xs);
    }

    .remaining-total,
    .remaining-counts {
      font-size: var(--dims-text-xs);
    }
  }
</style>
