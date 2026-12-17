<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';

  import { Rating } from 'ts-fsrs';
  import Button from './Button.svelte';
  import StudyCompletion from './StudyCompletion.svelte';
  import StudyHelpDialog from './StudyHelpDialog.svelte';
  import NoteEditor from '../notes/NoteEditor.svelte';
  import StudyCard from './StudyCard.svelte';
  import StudyControls from './StudyControls.svelte';
  import StudyHeader from './StudyHeader.svelte';
  import { studyState, type StudyTarget } from '../state/study.svelte.js';
  import { resolveStudyKey } from '../shortcuts.js';
  import { isBuiltinNoteTypeId } from '#lib/core/notetype/index.js';
  import { typedDiffRuns, type TypeDiffRun } from '#lib/core/render/typediff.js';
  import {
    clozeFrontText,
    isTypedStudyAnswerCorrect,
    studyCompletionBody,
    studyCompletionTitle,
    studyIntervalLabel,
    studyRemainingTotal
  } from './study-view.js';

  let { target }: { target: StudyTarget } = $props();

  let helpOpen = $state(false);
  let editOpen = $state(false);
  let sheet = $state(false);
  let inputUnlocked = $state(false);
  let typedRuns = $state<TypeDiffRun[]>([]);
  let moreOpen = $state(false);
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
    moreOpen = false;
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

  function openHelp(): void {
    moreOpen = false;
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

  const remainingTotal = $derived(studyRemainingTotal(studyState.remaining));

  const typedCorrect = $derived.by(() => {
    const current = studyState.current;
    if (!current || !studyState.diff) return false;
    return isTypedStudyAnswerCorrect({
      typed: studyState.typed,
      answer: current.note.fields.answer ?? '',
      diff: studyState.diff
    });
  });

  const clozeFrontHtml = $derived(clozeFrontText(studyState.current?.frontHtml ?? '', isCloze));

  const intervalLabel = $derived(studyIntervalLabel(studyState.current?.intervals));

  const completionTitle = $derived(studyCompletionTitle(studyState.futureDueAt));

  const completionBody = $derived.by(() =>
    studyCompletionBody({
      futureDueAt: studyState.futureDueAt,
      futureCount: studyState.futureCount,
      deckName: studyState.deckName,
      now: Date.now()
    })
  );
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
  <StudyHeader bind:moreOpen onedit={openEdit} onhelp={openHelp} />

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
      <StudyCard
        {remainingTotal}
        {isType}
        {isCloze}
        {isBuiltin}
        {clozeFrontHtml}
        {typedCorrect}
        {typedRuns}
        onreveal={reveal}
      />

      <StudyControls
        {isType}
        {inputUnlocked}
        intervals={studyState.current.intervals}
        onreveal={reveal}
        onrate={(rating) => void rate(rating)}
        onhelp={openHelp}
      />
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
    .study-main {
      width: 100%;
      padding: var(--dims-space-2) var(--dims-space-2) 0;
      gap: 0.75rem;
    }
  }

  /* Phone landscape: card left, controls right, 2×2 ratings (H P03). */
  @media (orientation: landscape) and (max-height: 500px) {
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
  }
</style>
