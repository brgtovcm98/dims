/**
 * P02 home state (H P02, C 4·10절). Derived counts come from the same
 * `core/queue` code the study screen uses, so group/deck numbers match.
 */
import {
  summarizeQueuesForTargets,
  summarizeReviewLogs,
  type TodaySummary
} from '#lib/client/repo/index.js';
import { toStudySettings } from '#lib/client/db/mappers.js';
import type { QueueTarget } from '#lib/core/queue/build.js';
import { dayStart } from '#lib/core/time/day.js';
import { getRuntime } from '../runtime.js';
import { formatStudyDate } from '../format.js';
import { app } from './app.svelte.js';

export interface DeckSummary {
  id: string;
  name: string;
  groupName: string | null;
  description: string;
  newCount: number;
  learningCount: number;
  reviewCount: number;
  total: number;
  done: boolean;
}

export interface GroupSummary {
  name: string;
  decks: DeckSummary[];
  newCount: number;
  learningCount: number;
  reviewCount: number;
  total: number;
}

class HomeState {
  loading = $state(true);
  loadedAt = $state(0);
  error = $state('');
  decks = $state<DeckSummary[]>([]);
  groups = $state<GroupSummary[]>([]);
  ungrouped = $state<DeckSummary[]>([]);
  today = $state<TodaySummary>({ reviewed: 0, studyMs: 0, again: 0, retention: null });
  todayDateLabel = $state('');
  todayDateLabelCompact = $state('');
  limitWarning = $state(false);

  private unsubscribe: (() => void) | null = null;
  private reloading = false;
  private dirty = false;
  private generation = 0;
  private retentionTimer: ReturnType<typeof setTimeout> | null = null;
  private retentionWaitResolve: (() => void) | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = getRuntime().bus.subscribe((message) => {
      if (
        message.tables.some((table) =>
          ['deck', 'note', 'card', 'review_log', 'settings', 'review_undo'].includes(table)
        )
      ) {
        void this.reload();
      }
    });
    if (this.loadedAt > 0) {
      // Re-entering home shows the previous data immediately; defer the heavy
      // refresh briefly so a quick move to another screen cancels it cleanly.
      this.startTimer = setTimeout(() => {
        this.startTimer = null;
        void this.reload();
      }, 100);
    } else {
      void this.reload();
    }
  }

  stop(): void {
    this.generation += 1;
    if (this.startTimer !== null) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    if (this.retentionTimer !== null) {
      clearTimeout(this.retentionTimer);
      this.retentionTimer = null;
    }
    const resolve = this.retentionWaitResolve;
    this.retentionWaitResolve = null;
    resolve?.();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private waitBeforeRetention(): Promise<void> {
    return new Promise((resolve) => {
      this.retentionWaitResolve = resolve;
      this.retentionTimer = setTimeout(() => {
        this.retentionTimer = null;
        this.retentionWaitResolve = null;
        resolve();
      }, 250);
    });
  }

  async reload(): Promise<void> {
    if (this.startTimer !== null) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    if (this.reloading) {
      this.dirty = true;
      return;
    }
    this.reloading = true;
    this.dirty = false;
    const generation = this.generation;
    try {
      const { db } = getRuntime();
      const now = Date.now();
      const settingsRow = await db.settings.get('singleton');
      if (!settingsRow) {
        this.error = '로컬 사본이 없습니다. 로그인해 주세요.';
        this.loading = false;
        return;
      }
      const settings = toStudySettings(settingsRow);
      const start = dayStart(now, settings.timezone, settings.dayStartHour);
      const [deckRows, todayLogs, undoRows] = await Promise.all([
        db.deck.toArray(),
        db.review_log.where('review_time').aboveOrEqual(start).toArray(),
        db.review_undo.toArray()
      ]);
      if (generation !== this.generation) return;
      const activeDecks = deckRows.filter((deck) => deck.deleted_at === null);
      const groupNames = [
        ...new Set(
          activeDecks.map((deck) => deck.group_name).filter((name): name is string => name !== null)
        )
      ];
      const targets: QueueTarget[] = [
        ...activeDecks.map((deck) => ({ deckId: deck.id })),
        ...groupNames.map((groupName) => ({ groupName }))
      ];
      const queues = await summarizeQueuesForTargets(db, {
        targets,
        now,
        seed: 1,
        preloaded: { settingsRow, deckRows, logRows: todayLogs, undoRows }
      });
      if (generation !== this.generation) return;
      const deckQueues = new Map(
        activeDecks.map((deck, index) => [deck.id, queues[index]] as const)
      );
      const groupQueues = new Map(
        groupNames.map((name, index) => [name, queues[activeDecks.length + index]] as const)
      );

      const summaries: DeckSummary[] = [];
      let dueReviews = 0;
      for (const deck of activeDecks) {
        const queue = deckQueues.get(deck.id)!;
        const learning = queue.counts.learningToday + queue.counts.dayLearning;
        const review = queue.counts.reviews;
        const newCount = queue.counts.new;
        const total = learning + review + newCount;
        dueReviews += queue.dueReviews;
        summaries.push({
          id: deck.id,
          name: deck.name,
          groupName: deck.group_name,
          description: deck.description,
          newCount,
          learningCount: learning,
          reviewCount: review,
          total,
          done: queue.total === 0
        });
      }

      summaries.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      const groupMap: Record<string, DeckSummary[]> = {};
      for (const deck of summaries) {
        if (deck.groupName === null) continue;
        (groupMap[deck.groupName] ??= []).push(deck);
      }

      this.decks = summaries;
      this.groups = Object.entries(groupMap)
        .sort((a, b) => a[0].localeCompare(b[0], 'ko'))
        .map(([name, decks]) => ({
          name,
          decks,
          newCount: sum(decks, 'newCount'),
          learningCount: sum(decks, 'learningCount'),
          reviewCount: sum(decks, 'reviewCount'),
          total: sum(decks, 'total')
        }));

      // C 4절: group numbers must use one global queue, not the sum of
      // per-deck queues (the daily limits apply once per group).
      for (const group of this.groups) {
        const queue = groupQueues.get(group.name)!;
        group.newCount = queue.counts.new;
        group.learningCount = queue.counts.learningToday + queue.counts.dayLearning;
        group.reviewCount = queue.counts.reviews;
        group.total = group.newCount + group.learningCount + group.reviewCount;
      }

      this.ungrouped = summaries.filter((deck) => deck.groupName === null);

      // Paint deck rows and today's counts first; 30-day retention logs only
      // affect the retention cell and are read after the first paint (J 8절).
      this.today = { ...summarizeReviewLogs(todayLogs, undoRows, start), retention: null };
      this.todayDateLabel = formatStudyDate(start, settings.timezone);
      this.todayDateLabelCompact = formatStudyDate(start, settings.timezone, true);
      this.limitWarning = dueReviews > settings.newPerDay * 10;
      this.error = '';
      this.loadedAt = now;
      this.loading = false;
      await this.waitBeforeRetention();
      if (generation !== this.generation) return;

      const retentionLogs = await db.review_log
        .where('review_time')
        .aboveOrEqual(start - 30 * 86_400_000)
        .toArray();
      if (generation !== this.generation) return;
      this.today = summarizeReviewLogs(retentionLogs, undoRows, start);
    } catch (error) {
      this.error = error instanceof Error ? error.message : '홈 데이터를 불러오지 못했습니다.';
    } finally {
      this.reloading = false;
      this.loading = false;
      if (this.dirty) {
        this.dirty = false;
        void this.reload();
      }
    }
  }

  async renameGroup(oldName: string, newName: string): Promise<void> {
    const { db } = getRuntime();
    const decks = (await db.deck.toArray()).filter(
      (deck) => deck.deleted_at === null && deck.group_name === oldName
    );
    const { upsertDeckLocally } = await import('#lib/client/write/actions/entities.js');
    // Pre-check name collisions in the target group so nothing is written on failure.
    const taken = new Set(
      (await db.deck.toArray())
        .filter((deck) => deck.deleted_at === null && deck.group_name === newName)
        .map((deck) => deck.name)
    );
    const moving: string[] = [];
    for (const deck of decks) {
      if (oldName !== newName && (taken.has(deck.name) || moving.includes(deck.name))) {
        throw new Error(`"${newName}" 그룹에 같은 이름의 덱(${deck.name})이 이미 있습니다.`);
      }
      moving.push(deck.name);
    }
    for (const deck of decks) {
      await upsertDeckLocally(getRuntime().store, {
        id: deck.id,
        groupName: newName,
        name: deck.name,
        description: deck.description
      });
    }
    app.toast('그룹 이름을 변경했습니다.');
    await this.reload();
  }
}

function sum(decks: DeckSummary[], key: 'newCount' | 'learningCount' | 'reviewCount' | 'total') {
  return decks.reduce((total, deck) => total + deck[key], 0);
}

export const homeState = new HomeState();
