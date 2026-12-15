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
import { renderFaces } from '#lib/core/render/faces.js';
import type { RenderMode } from '#lib/core/render/types.js';
import { diffTypedAnswer, type TypeDiffResult } from '#lib/core/render/typediff.js';
import { dayStart } from '#lib/core/time/day.js';
import { toStudyCard, toStudySettings } from '#lib/client/db/mappers.js';
import type { CardRow, NoteRow, NoteTypeVersionRow } from '#lib/client/db/tables.js';
import {
  buildQueueForTarget,
  summarizeReviewLogs,
  type TodaySummary
} from '#lib/client/repo/index.js';
import {
  buryCardsLocally,
  reviewCardLocally,
  setCardSuspendedLocally,
  undoLastReviewLocally
} from '#lib/client/index.js';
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
  mode: RenderMode;
  css: string;
  intervals: RatingInterval[];
}

export interface RemainingCounts {
  new: number;
  learning: number;
  review: number;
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
  today = $state<TodaySummary>({ reviewed: 0, studyMs: 0, again: 0, retention: null });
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
    getRuntime().triggers.notifyStudy();
    this.unsubscribe ??= getRuntime().bus.subscribe((message) => {
      if (message.tables.some((table) => ['card', 'review_log', 'note'].includes(table))) {
        void this.refreshRemaining();
      }
    });
    void this.reload();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  async reload(keepCardId?: string): Promise<void> {
    if (!this.target) return;
    this.loading = true;
    try {
      const { db } = getRuntime();
      const settingsRow = await db.settings.get('singleton');
      if (!settingsRow) throw new Error('로컬 사본이 없습니다. 로그인해 주세요.');
      const settings = toStudySettings(settingsRow);
      this.newPerDay = settings.newPerDay;
      this.reviewsPerDay = settings.reviewsPerDay;
      const now = Date.now();
      if (this.target.type === 'deck') {
        const deck = await db.deck.get(this.target.deckId);
        this.deckName = deck?.name ?? '';
        this.groupName = deck?.group_name ?? null;
        this.targetName = deck
          ? deck.group_name
            ? `${deck.group_name} / ${deck.name}`
            : deck.name
          : '덱';
      } else {
        this.deckName = '';
        this.groupName = null;
        this.targetName = this.target.name;
      }
      const queue = await buildQueueForTarget(db, {
        target:
          this.target.type === 'deck'
            ? { deckId: this.target.deckId }
            : { groupName: this.target.name },
        now,
        seed: 1
      });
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

      const nextId = keepCardId ?? queue.cardIds[0] ?? null;
      if (!nextId) {
        this.current = null;
        this.finished = true;
        this.revealed = false;
        const start = dayStart(now, settings.timezone, settings.dayStartHour);
        const [logs, undoRows] = await Promise.all([
          db.review_log.where('review_time').aboveOrEqual(start).toArray(),
          db.review_undo.toArray()
        ]);
        this.today = summarizeReviewLogs(logs, undoRows, start);
        this.futureDueAt = await this.findNextDue(settings.timezone, settings.dayStartHour);
        return;
      }

      this.finished = false;
      await this.loadCard(nextId, settings);
    } catch (error) {
      this.error = error instanceof Error ? error.message : '학습 데이터를 불러오지 못했습니다.';
    } finally {
      this.loading = false;
    }
  }

  private async loadCard(
    cardId: string,
    settings: ReturnType<typeof toStudySettings>,
    preserved?: {
      revealed: boolean;
      revealedAt: number;
      typed: string;
      diff: TypeDiffResult | null;
    }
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
    const deck = await db.deck.get(note.deck_id);
    const versionRow: NoteTypeVersionRow | undefined = await db.note_type_version.get(
      note.version_id
    );
    const tags = (await db.note_tag.where('note_id').equals(note.id).toArray())
      .filter((row) => row.deleted_at === null)
      .map((row) => row.tag);
    const deckName = deck
      ? deck.group_name
        ? `${deck.group_name} / ${deck.name}`
        : deck.name
      : '';

    const customDefinition = isBuiltinNoteTypeId(note.notetype)
      ? null
      : ((versionRow?.definition as NoteTypeDefinition | undefined) ?? null);
    if (!isBuiltinNoteTypeId(note.notetype) && !customDefinition) {
      throw new Error('노트 유형 정의를 찾지 못했습니다.');
    }

    const rendered = isBuiltinNoteTypeId(note.notetype)
      ? renderFaces({
          noteType: note.notetype,
          cardOrd: card.card_ord,
          fields: note.fields,
          deckName,
          tags
        })
      : renderFaces({
          noteType: note.notetype,
          templateId: card.template_id ?? '',
          fields: note.fields,
          definition: customDefinition as NoteTypeDefinition,
          deckName,
          tags
        });

    const intervals = previewIntervals({
      card: toStudyCard(card),
      now: Date.now(),
      settings
    }).map((item) => ({ rating: item.rating, intervalMs: item.intervalMs }));

    this.current = {
      card,
      note,
      definition: customDefinition,
      frontHtml: rendered.front,
      backHtml: rendered.back,
      mode: rendered.mode,
      css: customDefinition?.css ?? '',
      intervals
    };
    if (preserved) {
      this.revealed = preserved.revealed;
      this.revealedAt = preserved.revealedAt;
      this.typed = preserved.typed;
      this.diff =
        preserved.revealed && note.notetype === 'type'
          ? diffTypedAnswer(preserved.typed, note.fields.answer ?? '')
          : preserved.diff;
    } else {
      this.revealed = false;
      this.revealedAt = 0;
      this.typed = '';
      this.diff = null;
    }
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
      await this.loadCard(current.card.id, toStudySettings(settingsRow), {
        revealed: this.revealed,
        revealedAt: this.revealedAt,
        typed: this.typed,
        diff: this.diff
      });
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
      const result = await reviewCardLocally(getRuntime().store, {
        cardId: current.card.id,
        rating: rating as Grade,
        durationMs: duration
      });
      this.reviewStack.push(current.card.id);
      if (result.leech) {
        app.toast('보류되었습니다 · 편집', '편집', () => {
          this.requestEdit();
        });
      }
      await this.reload();
    } catch (error) {
      app.toast(error instanceof Error ? error.message : '평가를 저장하지 못했습니다.');
    } finally {
      this.busy = false;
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
      await undoLastReviewLocally(getRuntime().store, { cardId });
      this.reviewStack.pop();
      this.undoCount += 1;
      await this.reload(cardId);
      app.toast('되돌렸습니다.');
    } catch {
      app.toast('되돌릴 복습이 없습니다.');
    } finally {
      this.busy = false;
    }
  }

  async buryCard(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      await buryCardsLocally(getRuntime().store, { cardIds: [current.card.id] });
      await this.reload();
    } finally {
      this.busy = false;
    }
  }

  async buryNote(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      const cards = await getRuntime().db.card.where('note_id').equals(current.note.id).toArray();
      await buryCardsLocally(getRuntime().store, {
        cardIds: cards.filter((card) => card.deleted_at === null).map((card) => card.id)
      });
      await this.reload();
    } finally {
      this.busy = false;
    }
  }

  async suspendCurrent(): Promise<void> {
    const current = this.current;
    if (!current || this.busy) return;
    this.busy = true;
    try {
      await setCardSuspendedLocally(getRuntime().store, {
        cardId: current.card.id,
        suspended: true
      });
      await this.reload();
      app.toast('카드를 보류했습니다.');
    } finally {
      this.busy = false;
    }
  }

  private async refreshRemaining(): Promise<void> {
    if (!this.target) return;
    const { db } = getRuntime();
    const now = Date.now();
    const queue = await buildQueueForTarget(db, {
      target:
        this.target.type === 'deck'
          ? { deckId: this.target.deckId }
          : { groupName: this.target.name },
      now,
      seed: 1
    });
    this.remaining = {
      new: queue.counts.new,
      learning: queue.counts.learningToday + queue.counts.dayLearning,
      review: queue.counts.reviews
    };
    if (this.finished && queue.cardIds.length > 0) {
      await this.reload();
    }
  }

  private async findNextDue(timezone: string, dayStartHour: number): Promise<number | null> {
    if (!this.target) return null;
    const { db } = getRuntime();
    const now = Date.now();
    const start = dayStart(now, timezone, dayStartHour);
    const [decks, notes, cards] = await Promise.all([
      db.deck.toArray(),
      db.note.toArray(),
      db.card.toArray()
    ]);
    const activeDecks = new Set(
      decks
        .filter((deck) => {
          if (deck.deleted_at !== null) return false;
          return this.target!.type === 'deck'
            ? deck.id === this.target!.deckId
            : deck.group_name === this.target!.name;
        })
        .map((deck) => deck.id)
    );
    const activeNotes = new Set(
      notes
        .filter((note) => note.deleted_at === null && note.status === 'active')
        .map((note) => note.id)
    );
    let earliest: number | null = null;
    let upcoming = 0;
    for (const card of cards) {
      if (card.deleted_at !== null || card.suspended === 1) continue;
      if (!activeDecks.has(card.deck_id) || !activeNotes.has(card.note_id)) continue;
      if (card.due_at <= now) continue;
      if (card.due_at < start + 86_400_000) {
        upcoming += 1;
        if (earliest === null || card.due_at < earliest) earliest = card.due_at;
      }
    }
    this.futureCount = upcoming;
    return earliest;
  }
}

export const studyState = new StudyState();
