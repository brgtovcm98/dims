/**
 * P03 study session state (H P03, C 2·4·5·7·8절, J 8절).
 *
 * Queue calculation and rendering stay in `core`; writes go through the M2
 * client actions so offline reviews always reach the outbox.
 */
import type { Grade } from 'ts-fsrs';
import { Rating } from 'ts-fsrs';
import { isBuiltinNoteTypeId } from '#lib/core/notetype/index.js';
import { previewIntervals } from '#lib/core/scheduler/review.js';
import { renderClozeBackParts, renderFaces } from '#lib/core/render/faces.js';
import type { RenderMode } from '#lib/core/render/types.js';
import { diffTypedAnswer, type TypeDiffResult } from '#lib/core/render/typediff.js';
import { dayStart } from '#lib/core/time/day.js';
import { toStudyCard, toStudySettings } from '#lib/client/db/mappers.js';
import type { CardRow, DeckRow, NoteRow, NoteTypeVersionRow } from '#lib/client/db/tables.js';
import {
  applyReviewToSnapshot,
  buildStudySessionQueue,
  buryCardsLocally,
  loadStudySessionSnapshot,
  reviewCardLocally,
  setCardSuspendedLocally,
  summarizeSnapshotFutureDue,
  summarizeSnapshotToday,
  undoLastReviewLocally,
  type LocalReviewResult,
  type StudySessionSnapshot
} from '#lib/client/index.js';
import type { QueueResult, QueueTarget } from '#lib/core/queue/build.js';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import type { RatingInterval } from '../types.js';
import { getRuntime } from '../runtime.js';
import { app } from './app.svelte.js';

export type StudyTarget = { type: 'deck'; deckId: string } | { type: 'group'; name: string };

export interface StudyCardView {
  card: CardRow;
  note: NoteRow;
  definition: NoteTypeDefinition | null;
  frontHtml: string;
  backHtml: string;
  clozeBackHtml: string;
  clozeMemoHtml: string;
  mode: RenderMode;
  css: string;
  intervals: RatingInterval[];
}

export interface RemainingCounts {
  new: number;
  learning: number;
  review: number;
}

interface PreservedReveal {
  revealed: boolean;
  revealedAt: number;
  typed: string;
  diff: TypeDiffResult | null;
}

class StudyState {
  target = $state<StudyTarget | null>(null);
  targetName = $state('');
  deckName = $state('');
  groupName = $state<string | null>(null);
  loading = $state(true);
  error = $state('');
  current = $state<StudyCardView | null>(null);
  revealed = $state(false);
  typed = $state('');
  diff = $state<TypeDiffResult | null>(null);
  finished = $state(false);
  remaining = $state<RemainingCounts>({ new: 0, learning: 0, review: 0 });
  today = $state<TodaySummaryValue>({ reviewed: 0, studyMs: 0, again: 0, retention: null });
  newPerDay = $state(20);
  reviewsPerDay = $state(200);
  limitMessage = $state('');
  futureDueAt = $state<number | null>(null);
  futureCount = $state(0);
  editRequest = $state(0);

  private revealedAt = 0;
  private reviewStack: string[] = [];
  private undoCount = 0;
  private unsubscribe: (() => void) | null = null;
  private busy = false;
  private ownWrite = false;
  private externalPending = false;
  private refreshing = false;
  private loadingSession = false;
  private snapshot: StudySessionSnapshot | null = null;
  private tagCache = new Map<string, string[]>();
  private versionCache = new Map<string, NoteTypeVersionRow | null>();

  start(target: StudyTarget): void {
    this.target = target;
    this.deckName = '';
    this.groupName = null;
    this.reviewStack = [];
    this.undoCount = 0;
    this.loading = true;
    this.error = '';
    this.finished = false;
    this.current = null;
    this.revealed = false;
    this.typed = '';
    this.diff = null;
    this.remaining = { new: 0, learning: 0, review: 0 };
    this.today = { reviewed: 0, studyMs: 0, again: 0, retention: null };
    this.limitMessage = '';
    this.futureDueAt = null;
    this.futureCount = 0;
    this.snapshot = null;
    this.tagCache.clear();
    this.versionCache.clear();
    this.externalPending = false;
    getRuntime().triggers.notifyStudy();
    this.unsubscribe ??= getRuntime().bus.subscribe((message, meta) => {
      if (!message.tables.some((table) => ['card', 'review_log', 'note'].includes(table))) {
        return;
      }
      // This tab's own action already applied its result (incremental or reload).
      if (meta.self && message.origin === 'local' && this.ownWrite) return;
      this.requestExternalRefresh();
    });
    void this.reload();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.snapshot = null;
    this.tagCache.clear();
    this.versionCache.clear();
  }

  async reload(keepCardId?: string): Promise<void> {
    if (!this.target) return;
    this.loading = true;
    this.loadingSession = true;
    try {
      const { db } = getRuntime();
      const now = Date.now();
      const snapshot = await loadStudySessionSnapshot(db, {
        target: queueTarget(this.target),
        now
      });
      this.snapshot = snapshot;
      this.tagCache.clear();
      this.versionCache.clear();
      this.newPerDay = snapshot.settings.newPerDay;
      this.reviewsPerDay = snapshot.settings.reviewsPerDay;
      this.applySnapshotHeader(snapshot);

      const queue = buildStudySessionQueue(snapshot, { now, seed: 1 });
      this.applyQueueState(queue);

      const nextId = keepCardId ?? queue.cardIds[0] ?? null;
      if (!nextId) {
        this.current = null;
        this.finished = true;
        this.revealed = false;
        this.today = summarizeSnapshotToday(snapshot);
        const future = summarizeSnapshotFutureDue(snapshot, now);
        this.futureDueAt = future.futureDueAt;
        this.futureCount = future.futureCount;
        return;
      }

      this.finished = false;
      await this.showCardFromSnapshot(nextId, snapshot, snapshot.settings);
    } catch (error) {
      this.error = error instanceof Error ? error.message : '학습 데이터를 불러오지 못했습니다.';
    } finally {
      this.loading = false;
      this.loadingSession = false;
      this.afterBusy();
    }
  }

  private applySnapshotHeader(snapshot: StudySessionSnapshot): void {
    if ('deckId' in snapshot.target) {
      const deck = snapshot.primaryDeck;
      this.deckName = deck?.name ?? '';
      this.groupName = deck?.group_name ?? null;
      this.targetName = deck
        ? deck.group_name
          ? `${deck.group_name} / ${deck.name}`
          : deck.name
        : '덱';
      return;
    }
    this.deckName = '';
    this.groupName = null;
    this.targetName = snapshot.target.groupName;
  }

  private applyQueueState(queue: QueueResult): void {
    this.remaining = {
      new: queue.counts.new,
      learning: queue.counts.learningToday + queue.counts.dayLearning,
      review: queue.counts.reviews
    };
    this.limitMessage = queue.limitReached.new
      ? '신규 카드 한도에 도달했습니다.'
      : queue.limitReached.reviews
        ? '복습 카드 한도에 도달했습니다.'
        : '';
  }

  private async showCardFromSnapshot(
    cardId: string,
    snapshot: StudySessionSnapshot,
    settings: ReturnType<typeof toStudySettings>,
    preserved?: PreservedReveal
  ): Promise<void> {
    const cardRow = snapshot.cardRowsById.get(cardId);
    if (!cardRow || cardRow.deleted_at !== null) {
      this.current = null;
      await this.reload();
      return;
    }
    const noteRow = snapshot.noteRowsById.get(cardRow.note_id);
    if (!noteRow || noteRow.deleted_at !== null) {
      this.current = null;
      await this.reload();
      return;
    }
    const view = await this.renderCardView(
      cardRow,
      noteRow,
      settings,
      Date.now(),
      snapshot.deckRowsById.get(noteRow.deck_id)
    );
    this.setCurrentView(view, preserved);
  }

  private setCurrentView(view: StudyCardView, preserved?: PreservedReveal): void {
    this.current = view;
    if (preserved) {
      this.revealed = preserved.revealed;
      this.revealedAt = preserved.revealedAt;
      this.typed = preserved.typed;
      this.diff =
        preserved.revealed && view.note.notetype === 'type'
          ? diffTypedAnswer(preserved.typed, view.note.fields.answer ?? '')
          : preserved.diff;
    } else {
      this.revealed = false;
      this.revealedAt = 0;
      this.typed = '';
      this.diff = null;
    }
  }

  private async renderCardView(
    cardRow: CardRow,
    noteRow: NoteRow,
    settings: ReturnType<typeof toStudySettings>,
    now: number,
    deckRow: DeckRow | undefined
  ): Promise<StudyCardView> {
    const { db } = getRuntime();
    let customDefinition: NoteTypeDefinition | null = null;
    if (!isBuiltinNoteTypeId(noteRow.notetype)) {
      if (!this.versionCache.has(noteRow.version_id)) {
        const versionRow = await db.note_type_version.get(noteRow.version_id);
        this.versionCache.set(noteRow.version_id, versionRow ?? null);
      }
      customDefinition =
        (this.versionCache.get(noteRow.version_id)?.definition as NoteTypeDefinition | undefined) ??
        null;
      if (!customDefinition) {
        throw new Error('노트 유형 정의를 찾지 못했습니다.');
      }
    }

    let tags: string[] = [];
    if (!isBuiltinNoteTypeId(noteRow.notetype)) {
      if (!this.tagCache.has(noteRow.id)) {
        const rows = await db.note_tag.where('note_id').equals(noteRow.id).toArray();
        this.tagCache.set(
          noteRow.id,
          rows.filter((row) => row.deleted_at === null).map((row) => row.tag)
        );
      }
      tags = this.tagCache.get(noteRow.id) ?? [];
    }

    const deck = deckRow ?? (await db.deck.get(noteRow.deck_id));
    const deckName = deck
      ? deck.group_name
        ? `${deck.group_name} / ${deck.name}`
        : deck.name
      : '';

    const rendered = isBuiltinNoteTypeId(noteRow.notetype)
      ? renderFaces({
          noteType: noteRow.notetype,
          cardOrd: cardRow.card_ord,
          fields: noteRow.fields,
          deckName,
          tags
        })
      : renderFaces({
          noteType: noteRow.notetype,
          templateId: cardRow.template_id ?? '',
          fields: noteRow.fields,
          definition: customDefinition as NoteTypeDefinition,
          deckName,
          tags
        });

    const clozeParts =
      noteRow.notetype === 'cloze' ? renderClozeBackParts(noteRow.fields, cardRow.card_ord) : null;

    const intervals = previewIntervals({
      card: toStudyCard(cardRow),
      now,
      settings
    }).map((item) => ({ rating: item.rating, intervalMs: item.intervalMs }));

    return {
      card: cardRow,
      note: noteRow,
      definition: customDefinition,
      frontHtml: rendered.front,
      backHtml: rendered.back,
      clozeBackHtml: clozeParts?.sentence ?? rendered.back,
      clozeMemoHtml: clozeParts?.memo ?? '',
      mode: rendered.mode,
      css: customDefinition?.css ?? '',
      intervals
    };
  }

  private async loadCardFromDb(
    cardId: string,
    settings: ReturnType<typeof toStudySettings>,
    preserved?: PreservedReveal
  ): Promise<void> {
    const { db } = getRuntime();
    const card = await db.card.get(cardId);
    if (!card || card.deleted_at !== null) {
      this.current = null;
      await this.reload();
      return;
    }
    const note = await db.note.get(card.note_id);
    if (!note || note.deleted_at !== null) {
      this.current = null;
      await this.reload();
      return;
    }
    this.tagCache.delete(note.id);
    this.versionCache.delete(note.version_id);
    const view = await this.renderCardView(card, note, settings, Date.now(), undefined);
    this.setCurrentView(view, preserved);
  }

  /** Re-render the current card after D06 edit/close without resetting the session. */
  async refreshCurrent(): Promise<void> {
    const current = this.current;
    if (!current) return;
    const { db } = getRuntime();
    const card = await db.card.get(current.card.id);
    if (!card || card.deleted_at !== null) {
      await this.reload();
      return;
    }
    const settingsRow = await db.settings.get('singleton');
    if (!settingsRow) {
      await this.reload();
      return;
    }
    try {
      await this.loadCardFromDb(current.card.id, toStudySettings(settingsRow), {
        revealed: this.revealed,
        revealedAt: this.revealedAt,
        typed: this.typed,
        diff: this.diff
      });
      // The edit may change note fields, tags, cards or queue membership, so
      // rebuild the session snapshot while keeping the rendered current card.
      await this.refreshSnapshot();
    } catch (error) {
      this.error = error instanceof Error ? error.message : '학습 데이터를 불러오지 못했습니다.';
    }
  }

  requestEdit(): void {
    this.editRequest += 1;
  }

  msSinceReveal(): number {
    return this.revealed ? performance.now() - this.revealedAt : Number.POSITIVE_INFINITY;
  }

  reveal(): void {
    if (!this.current || this.revealed || this.busy) return;
    this.revealed = true;
    this.revealedAt = performance.now();
    if (this.current.note.notetype === 'type') {
      this.diff = diffTypedAnswer(this.typed, this.current.note.fields.answer ?? '');
    }
  }

  async rate(rating: Rating): Promise<void> {
    const current = this.current;
    if (!current || !this.revealed || this.busy) return;
    if (performance.now() - this.revealedAt < 300) return;
    this.busy = true;
    try {
      const duration = Math.round(performance.now() - this.revealedAt);
      let result: LocalReviewResult;
      this.ownWrite = true;
      try {
        result = await reviewCardLocally(getRuntime().store, {
          cardId: current.card.id,
          rating: rating as Grade,
          durationMs: duration
        });
      } finally {
        this.ownWrite = false;
      }
      this.reviewStack.push(current.card.id);
      if (result.leech) {
        app.toast('보류되었습니다 · 편집', '편집', () => {
          this.requestEdit();
        });
      }
      const snapshot = this.snapshot;
      const now = Date.now();
      if (
        !snapshot ||
        dayStart(now, snapshot.settings.timezone, snapshot.settings.dayStartHour) !== snapshot.start
      ) {
        await this.reload();
        return;
      }
      applyReviewToSnapshot(snapshot, {
        card: result.card,
        buriedCards: result.buriedCards,
        log: result.log
      });
      const queue = buildStudySessionQueue(snapshot, { now, seed: 1 });
      this.applyQueueState(queue);
      this.today = summarizeSnapshotToday(snapshot);
      const nextId = queue.cardIds[0] ?? null;
      if (!nextId) {
        this.current = null;
        this.finished = true;
        this.revealed = false;
        const future = summarizeSnapshotFutureDue(snapshot, now);
        this.futureDueAt = future.futureDueAt;
        this.futureCount = future.futureCount;
        return;
      }
      this.finished = false;
      await this.showCardFromSnapshot(nextId, snapshot, snapshot.settings);
    } catch (error) {
      app.toast(error instanceof Error ? error.message : '평가를 저장하지 못했습니다.');
    } finally {
      this.busy = false;
      this.afterBusy();
    }
  }

  async undo(): Promise<void> {
    if (this.busy) return;
    if (this.reviewStack.length === 0) {
      app.toast('되돌릴 복습이 없습니다.');
      return;
    }
    if (this.undoCount >= 10) {
      app.toast('되돌리기는 한 세션에서 10회까지 가능합니다.');
      return;
    }
    const cardId = this.reviewStack[this.reviewStack.length - 1];
    this.busy = true;
    try {
      this.ownWrite = true;
      try {
        await undoLastReviewLocally(getRuntime().store, { cardId });
      } finally {
        this.ownWrite = false;
      }
      this.reviewStack.pop();
      this.undoCount += 1;
      await this.reload(cardId);
      app.toast('되돌렸습니다.');
    } catch {
      app.toast('되돌릴 복습이 없습니다.');
    } finally {
      this.busy = false;
      this.afterBusy();
    }
  }

  async buryCard(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      this.ownWrite = true;
      try {
        await buryCardsLocally(getRuntime().store, { cardIds: [current.card.id] });
      } finally {
        this.ownWrite = false;
      }
      await this.reload();
    } finally {
      this.busy = false;
      this.afterBusy();
    }
  }

  async buryNote(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      const cards = await getRuntime().db.card.where('note_id').equals(current.note.id).toArray();
      this.ownWrite = true;
      try {
        await buryCardsLocally(getRuntime().store, {
          cardIds: cards.filter((card) => card.deleted_at === null).map((card) => card.id)
        });
      } finally {
        this.ownWrite = false;
      }
      await this.reload();
    } finally {
      this.busy = false;
      this.afterBusy();
    }
  }

  async suspendCurrent(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      this.ownWrite = true;
      try {
        await setCardSuspendedLocally(getRuntime().store, {
          cardId: current.card.id,
          suspended: true
        });
      } finally {
        this.ownWrite = false;
      }
      await this.reload();
      app.toast('카드를 보류했습니다.');
    } finally {
      this.busy = false;
      this.afterBusy();
    }
  }

  private requestExternalRefresh(): void {
    if (this.busy || this.loading || this.loadingSession || this.refreshing) {
      this.externalPending = true;
      return;
    }
    void this.refreshFromDb();
  }

  private async refreshFromDb(): Promise<void> {
    if (!this.target) return;
    if (this.busy || this.loading || this.loadingSession || this.refreshing) {
      this.externalPending = true;
      return;
    }
    const target = this.target;
    this.refreshing = true;
    try {
      const now = Date.now();
      const snapshot = await loadStudySessionSnapshot(getRuntime().db, {
        target: queueTarget(target),
        now
      });
      if (this.target !== target) return;
      this.snapshot = snapshot;
      this.tagCache.clear();
      this.versionCache.clear();
      this.newPerDay = snapshot.settings.newPerDay;
      this.reviewsPerDay = snapshot.settings.reviewsPerDay;
      this.applySnapshotHeader(snapshot);
      const queue = buildStudySessionQueue(snapshot, { now, seed: 1 });
      this.applyQueueState(queue);
      if (this.finished) {
        this.today = summarizeSnapshotToday(snapshot);
        const future = summarizeSnapshotFutureDue(snapshot, now);
        this.futureDueAt = future.futureDueAt;
        this.futureCount = future.futureCount;
        if (queue.cardIds.length > 0) await this.reload();
      }
    } catch (error) {
      this.error = error instanceof Error ? error.message : '학습 데이터를 불러오지 못했습니다.';
    } finally {
      this.refreshing = false;
      this.afterBusy();
    }
  }

  /** Rebuild the snapshot and remaining counts without touching the current card view. */
  private async refreshSnapshot(): Promise<void> {
    if (!this.target || this.busy) return;
    const target = this.target;
    const now = Date.now();
    const snapshot = await loadStudySessionSnapshot(getRuntime().db, {
      target: queueTarget(target),
      now
    });
    if (this.target !== target) return;
    this.snapshot = snapshot;
    this.tagCache.clear();
    this.versionCache.clear();
    this.applySnapshotHeader(snapshot);
    const queue = buildStudySessionQueue(snapshot, { now, seed: 1 });
    this.applyQueueState(queue);
  }

  private afterBusy(): void {
    if (
      this.externalPending &&
      !this.busy &&
      !this.loading &&
      !this.loadingSession &&
      !this.refreshing
    ) {
      this.externalPending = false;
      void this.refreshFromDb();
    }
  }
}

type TodaySummaryValue = ReturnType<typeof summarizeSnapshotToday>;

function queueTarget(target: StudyTarget): QueueTarget {
  return target.type === 'deck' ? { deckId: target.deckId } : { groupName: target.name };
}

export const studyState = new StudyState();
