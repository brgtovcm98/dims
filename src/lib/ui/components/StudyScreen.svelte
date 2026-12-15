<script lang="ts">
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';

  import { Rating } from 'ts-fsrs';
  import CardView from './CardView.svelte';
  import RatingBar from './RatingBar.svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import StatusBar from './StatusBar.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import TextField from './TextField.svelte';
  import { studyState, type StudyTarget } from '../state/study.svelte.js';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';
  import { resolveStudyKey } from '../shortcuts.js';
  import { typedDiffRuns, type TypeDiffRun } from '#lib/core/render/typediff.js';
  import { formatInterval } from '../format.js';

  let { target }: { target: StudyTarget } = $props();

  let helpOpen = $state(false);
  let inputUnlocked = $state(false);
  let typedRuns = $state<TypeDiffRun[]>([]);
  let lastKey = '';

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

  onDestroy(() => studyState.stop());

  function reveal(): void {
    studyState.reveal();
    inputUnlocked = false;
    window.setTimeout(() => (inputUnlocked = true), 300);
    if (studyState.current?.note.notetype === 'type') {
      typedRuns = typedDiffRuns(studyState.typed, studyState.current.note.fields.answer ?? '');
    }
  }

  async function rate(rating: Rating): Promise<void> {
    await studyState.rate(rating);
    typedRuns = [];
  }

  function handleKeydown(event: KeyboardEvent): void {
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
      dialogOpen: helpOpen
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
        if (studyState.current) window.location.href = studyState.current.editHref;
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

<div class="study-shell" data-intervals={intervalLabel}>
  <header class="study-header">
    <button type="button" class="exit" onclick={() => goto(resolve('/(local)'))}>
      <Icon name="back" /> 나가기
    </button>
    <div class="title">
      <strong>{studyState.targetName || '학습'}</strong>
      <span class="muted small">
        신규 {studyState.remaining.new} · 학습 {studyState.remaining.learning} · 복습
        {studyState.remaining.review}
      </span>
    </div>
    <div class="header-actions">
      <StatusBar compact />
      <details class="more">
        <summary aria-label="더보기"><Icon name="more" /></summary>
        <div class="menu-pop">
          <button type="button" onclick={() => void studyState.undo()}>되돌리기</button>
          <button type="button" onclick={() => void studyState.buryCard()}>카드 매장</button>
          <button type="button" onclick={() => void studyState.buryNote()}>노트 매장</button>
          <button type="button" onclick={() => void studyState.suspendCurrent()}>보류</button>
          {#if studyState.current}
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- dynamic note id -->
            <a href={studyState.current.editHref}>노트 편집</a>
          {/if}
          <button type="button" onclick={() => (helpOpen = true)}>평가 도움말</button>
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
      <div class="state-card completion">
        <span class="done-icon"><Icon name="check" size={24} /></span>
        <h1>{completionTitle}</h1>
        <p class="muted">{completionBody}</p>
        {#if studyState.limitMessage}
          <p class="muted small">{studyState.limitMessage}</p>
        {/if}
        <Button variant="primary" onclick={() => goto(resolve('/(local)'))}>홈으로</Button>
      </div>
    {:else if studyState.current}
      <section class="card-column">
        <div
          class="card-area"
          class:revealed={studyState.revealed}
          role="group"
          aria-label="학습 카드 (탭하면 정답 보기)"
          onpointerup={() => {
            if (!studyState.revealed) reveal();
          }}
        >
          <!-- A shadow root cannot be removed, so re-create the host when the mode changes. -->
          {#key studyState.current.mode}
            <CardView
              html={studyState.revealed
                ? studyState.current.backHtml
                : studyState.current.frontHtml}
              mode={studyState.current.mode}
              face={studyState.revealed ? 'back' : 'front'}
              css={studyState.current.css}
              db={getRuntime().db}
              online={app.online}
            />
          {/key}
        </div>

        {#if studyState.current.note.notetype === 'type' && !studyState.revealed}
          <form
            class="typed"
            onsubmit={(event) => {
              event.preventDefault();
              reveal();
            }}
          >
            <TextField
              label="답 입력"
              bind:value={studyState.typed}
              autocomplete="off"
              inputmode="text"
              onenter={reveal}
            />
            <Button type="submit" variant="secondary">정답 보기</Button>
          </form>
        {/if}
      </section>

      <section class="controls" aria-label="학습 조작">
        {#if !studyState.revealed}
          <div class="reveal-row">
            <Button variant="primary" onclick={reveal}>정답 보기</Button>
          </div>
        {:else}
          {#if typedRuns.length > 0}
            <div class="typed-diff" aria-label="입력한 답 비교">
              {#each typedRuns as run, index (index)}
                <span
                  class={run.kind === 'good'
                    ? 'typeGood'
                    : run.kind === 'bad'
                      ? 'typeBad'
                      : 'typeMissed'}
                >
                  {run.text}
                </span>
              {/each}
            </div>
          {/if}
          <RatingBar
            intervals={studyState.current.intervals}
            disabled={!inputUnlocked || studyState.loading}
            onrate={(rating) => void rate(rating)}
          />
          <button type="button" class="help-link" onclick={() => (helpOpen = true)}>
            <Icon name="help" /> 평가가 어렵나요?
          </button>
        {/if}
      </section>
    {/if}
  </main>
</div>

<ConfirmDialog
  open={helpOpen}
  title="어떻게 평가해야 할까요?"
  confirmLabel="확인"
  showCancel={false}
  onconfirm={() => {
    helpOpen = false;
  }}
  oncancel={() => {
    helpOpen = false;
  }}
>
  <p class="muted small">
    <strong>다시</strong>: 기억하지 못했습니다. 간격이 크게 줄어듭니다.<br />
    <strong>어려움</strong>: 겨우 떠올렸습니다.<br />
    <strong>좋음</strong>: 정확하게 기억했습니다.<br />
    <strong>쉬움</strong>: 아주 쉽게 떠올렸습니다.
  </p>
  <p class="muted small">기억하지 못했으면 어려움이 아니라 다시를 선택하세요.</p>
</ConfirmDialog>

<style>
  .study-shell {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    padding-bottom: env(safe-area-inset-bottom);
  }

  .study-header {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
    padding: 10px var(--dims-space-2);
    border-bottom: 1px solid var(--dims-border);
    background: var(--dims-paper);
    min-height: 56px;
  }

  .exit {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    padding: 8px;
    border-radius: var(--dims-radius-sm);
  }

  .exit:hover {
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .title {
    display: flex;
    flex-direction: column;
    gap: 0;
    min-width: 0;
    flex: 1;
  }

  .title strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    max-width: 240px;
  }

  .more {
    position: relative;
  }

  .more summary {
    list-style: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--dims-radius-sm);
    cursor: pointer;
    color: var(--dims-ink-muted);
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
    top: 44px;
    z-index: 20;
    min-width: 180px;
    padding: 6px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
    display: flex;
    flex-direction: column;
  }

  .menu-pop button,
  .menu-pop a {
    border: 0;
    background: transparent;
    color: var(--dims-ink);
    text-align: left;
    padding: 9px 10px;
    border-radius: var(--dims-radius-sm);
    font-size: var(--dims-text-sm);
  }

  .menu-pop button:hover,
  .menu-pop a:hover {
    background: var(--dims-soft);
  }

  .study-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    width: min(880px, 100%);
    margin: 0 auto;
    padding: var(--dims-space-3) var(--dims-space-2) var(--dims-space-4);
  }

  .card-column {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    flex: 1;
  }

  .card-area {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 240px;
    padding: var(--dims-space-4);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    cursor: pointer;
  }

  .card-area.revealed {
    cursor: default;
  }

  .reveal-row {
    display: flex;
    justify-content: center;
  }

  .reveal-row :global(.btn) {
    width: 240px;
    min-height: 48px;
  }

  .typed {
    display: flex;
    align-items: flex-end;
    gap: var(--dims-space-1);
  }

  .typed :global(.field) {
    flex: 1;
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
  }

  .typed-diff {
    font-size: var(--dims-text-lg);
    line-height: 1.5;
    padding: 4px 0;
    overflow-wrap: anywhere;
  }

  .typeGood {
    color: var(--dims-review);
  }

  .typeBad {
    color: var(--dims-danger);
    text-decoration: underline;
  }

  .typeMissed {
    color: var(--dims-learning);
    text-decoration: underline dashed;
  }

  .help-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    align-self: center;
    border: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    padding: 4px;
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

  .completion {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    padding: var(--dims-space-5);
  }

  .done-icon {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: var(--dims-surface-success);
    color: var(--dims-review);
  }

  .card-skeleton {
    min-height: 320px;
    margin: auto;
    width: 100%;
  }

  @media (max-width: 767px) {
    .study-header {
      gap: var(--dims-space-1);
    }

    .header-actions {
      max-width: none;
    }

    .header-actions :global(.status) {
      width: 36px;
      justify-content: center;
      padding: 0;
    }

    .header-actions :global(.status .text) {
      display: none;
    }

    .study-main {
      padding: var(--dims-space-2);
      gap: var(--dims-space-1);
    }

    .card-area {
      padding: var(--dims-space-2);
      min-height: 200px;
    }

    .reveal-row :global(.btn) {
      width: 100%;
    }

    .controls {
      position: sticky;
      bottom: 0;
      z-index: 10;
      padding: var(--dims-space-1);
      padding-bottom: calc(var(--dims-space-1) + env(safe-area-inset-bottom));
    }
  }

  /* Phone landscape: card left, controls right, 2×2 ratings (H P03). */
  @media (orientation: landscape) and (max-height: 500px) {
    .study-main {
      flex-direction: row;
      gap: var(--dims-space-2);
      max-width: none;
      padding: var(--dims-space-1) var(--dims-space-2);
    }

    .card-column {
      flex: 1;
      min-width: 0;
    }

    .card-area {
      min-height: 0;
      padding: var(--dims-space-2);
    }

    .controls {
      width: 240px;
      flex: 0 0 auto;
      justify-content: center;
      position: static;
    }

    .controls :global(.ratings) {
      grid-template-columns: repeat(2, 101px);
      justify-content: center;
    }

    .controls :global(.rating) {
      min-height: 74px;
      width: 101px;
    }
  }
</style>
