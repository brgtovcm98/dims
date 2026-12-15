import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { State } from 'ts-fsrs';
import { getDimsDB, type CardRow, type DeckRow, type NoteRow } from '#lib/client/index.js';
import { defaultSettingsRow, INITIAL_SYNC_STATE } from '#lib/client/db/mappers.js';
import { buildQueueForTarget } from '#lib/client/repo/index.js';
import { homeState } from './home.svelte.js';

const NOW = Date.parse('2026-06-15T12:00:00.000Z');
const DAY = 86_400_000;
const NEW_PER_DAY = 20;
const REVIEWS_PER_DAY = 200;
const BENCH = process.env.DIMS_BENCH === '1';

interface SeedOptions {
  now: number;
  decks: number;
  groups: number;
  review: number;
  learning: number;
  newCards: number;
  suspended: number;
  buried: number;
}

const SMALL_SEED: SeedOptions = {
  now: NOW,
  decks: 10,
  groups: 2,
  review: 10,
  learning: 5,
  newCards: 2,
  suspended: 10,
  buried: 3
};

const LARGE_SEED: SeedOptions = {
  now: NOW,
  decks: 250,
  groups: 10,
  review: 80,
  learning: 20,
  newCards: 80,
  suspended: 10,
  buried: 10
};

interface SeedSummary {
  db: ReturnType<typeof getDimsDB>;
  now: number;
}

async function seedData(options: SeedOptions): Promise<SeedSummary> {
  const now = options.now;
  const db = getDimsDB();
  await db.delete();
  await db.open();

  const settings = {
    ...defaultSettingsRow(now),
    timezone: 'UTC',
    day_start_hour: 0,
    new_per_day: NEW_PER_DAY,
    reviews_per_day: REVIEWS_PER_DAY
  };

  const decks: DeckRow[] = [];
  const notes: NoteRow[] = [];
  const cards: CardRow[] = [];
  const decksPerGroup = options.decks / options.groups;
  const cardsPerDeck =
    options.review + options.learning + options.newCards + options.suspended + options.buried;

  let noteSeq = 0;
  for (let groupIndex = 0; groupIndex < options.groups; groupIndex += 1) {
    for (let deckIndex = 0; deckIndex < decksPerGroup; deckIndex += 1) {
      const deckId = `deck-${groupIndex}-${deckIndex}`;
      decks.push({
        id: deckId,
        group_name: `group-${groupIndex}`,
        name: `Deck ${groupIndex}-${deckIndex}`,
        description: '',
        created_at: now,
        updated_at: now,
        deleted_at: null,
        device_id: 'device-a',
        server_seq: 1
      });

      for (let offset = 0; offset < cardsPerDeck; offset += 1) {
        const noteId = `note-${String(noteSeq).padStart(8, '0')}`;
        noteSeq += 1;
        notes.push({
          id: noteId,
          deck_id: deckId,
          notetype: 'basic',
          version_id: 'basic@1',
          fields: { front: noteId, back: noteId },
          sort_text: noteId,
          checksum: noteSeq,
          status: 'active',
          source: 'ui',
          source_ref: null,
          created_at: now,
          updated_at: now,
          deleted_at: null,
          device_id: 'device-a',
          server_seq: 1
        });

        let state: number;
        let dueAt = now;
        let suspended: 0 | 1 = 0;
        let buriedUntil: number | null = null;

        if (offset < options.review) {
          state = State.Review;
          dueAt = now - 2 * DAY;
        } else if (offset < options.review + options.learning) {
          state = State.Learning;
          dueAt = now - 5 * 60_000;
        } else if (offset < options.review + options.learning + options.newCards) {
          state = State.New;
        } else if (
          offset <
          options.review + options.learning + options.newCards + options.suspended
        ) {
          state = State.New;
          suspended = 1;
        } else {
          state = State.Review;
          dueAt = now - 2 * DAY;
          buriedUntil = now + DAY;
        }

        cards.push({
          id: `card-${String(noteSeq).padStart(8, '0')}`,
          note_id: noteId,
          template_id: null,
          card_ord: 0,
          deck_id: deckId,
          state,
          due_at: dueAt,
          stability: null,
          stability_fast: null,
          difficulty: null,
          step: 0,
          reps: 0,
          lapses: 0,
          last_review_at: null,
          suspended,
          buried_until: buriedUntil,
          model_version: 'FSRS-7',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          device_id: 'device-a',
          server_seq: 1
        });
      }
    }
  }

  await db.transaction('rw', [db.settings, db.sync_state, db.deck, db.note, db.card], async () => {
    await db.settings.put(settings);
    await db.sync_state.put({ ...INITIAL_SYNC_STATE, device_id: 'device-a' });
    await db.deck.bulkPut(decks);
    await db.note.bulkPut(notes);
    await db.card.bulkPut(cards);
  });

  return { db, now };
}

function expectedDeckCounts(options: SeedOptions) {
  const reviewCount = Math.min(REVIEWS_PER_DAY, options.review);
  const newCapacity = Math.min(NEW_PER_DAY, Math.max(0, REVIEWS_PER_DAY - reviewCount));
  const newCount = Math.min(options.newCards, newCapacity);
  return {
    newCount,
    learningCount: options.learning,
    reviewCount,
    total: newCount + options.learning + reviewCount
  };
}

function expectedGroupCounts(options: SeedOptions) {
  const decksPerGroup = options.decks / options.groups;
  const reviewCount = Math.min(REVIEWS_PER_DAY, decksPerGroup * options.review);
  const newCapacity = Math.min(NEW_PER_DAY, Math.max(0, REVIEWS_PER_DAY - reviewCount));
  const newCount = Math.min(decksPerGroup * options.newCards, newCapacity);
  const learningCount = decksPerGroup * options.learning;
  return {
    newCount,
    learningCount,
    reviewCount,
    total: newCount + learningCount + reviewCount
  };
}

async function reloadHomeAt(now: number): Promise<void> {
  const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    await homeState.reload();
  } finally {
    nowSpy.mockRestore();
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function assertHomeSummaries(options: SeedOptions): void {
  const deckCounts = expectedDeckCounts(options);
  const groupCounts = expectedGroupCounts(options);
  const home = homeState;
  expect(home.error).toBe('');
  expect(home.decks).toHaveLength(options.decks);
  expect(home.groups).toHaveLength(options.groups);
  for (const deck of home.decks) {
    expect(deck).toMatchObject({ ...deckCounts, done: false });
  }
  for (const group of home.groups) {
    expect(group).toMatchObject(groupCounts);
  }
  expect(home.today).toEqual({ reviewed: 0, studyMs: 0, again: 0, retention: null });
  expect(home.limitWarning).toBe(options.decks * deckCounts.reviewCount > NEW_PER_DAY * 10);
}

function assertStudyQueues(options: SeedOptions, db: SeedSummary['db']): Promise<void> {
  return (async () => {
    const deckCounts = expectedDeckCounts(options);
    const groupCounts = expectedGroupCounts(options);
    const deckQueue = await buildQueueForTarget(db, {
      target: { deckId: 'deck-0-0' },
      now: NOW,
      seed: 1
    });
    expect(deckQueue.counts).toEqual({
      learningToday: deckCounts.learningCount,
      dayLearning: 0,
      reviews: deckCounts.reviewCount,
      new: deckCounts.newCount
    });
    expect(deckQueue.cardIds).toHaveLength(deckCounts.total);

    const groupQueue = await buildQueueForTarget(db, {
      target: { groupName: 'group-0' },
      now: NOW,
      seed: 1
    });
    expect(groupQueue.counts).toEqual({
      learningToday: groupCounts.learningCount,
      dayLearning: 0,
      reviews: groupCounts.reviewCount,
      new: groupCounts.newCount
    });
    expect(groupQueue.cardIds).toHaveLength(groupCounts.total);
  })();
}

afterAll(async () => {
  await getDimsDB().delete();
});

describe('home and study queue integrity (small fixture)', () => {
  it('keeps home and study queue counts correct with a small fixed-time fixture', async () => {
    const { db } = await seedData(SMALL_SEED);
    expect(await db.card.count()).toBe(
      SMALL_SEED.decks *
        (SMALL_SEED.review +
          SMALL_SEED.learning +
          SMALL_SEED.newCards +
          SMALL_SEED.suspended +
          SMALL_SEED.buried)
    );

    await reloadHomeAt(NOW);
    assertHomeSummaries(SMALL_SEED);
    await assertStudyQueues(SMALL_SEED, db);
  });
});

/**
 * fake-indexeddb benchmark only (DIMS_BENCH=1). These timings are for
 * regression tracking, not the A 4절 browser target; actual Chromium
 * measurement is a follow-up and 200ms/100ms assertions are intentionally not
 * made here (docs/A 9절 "M3 Wave 2 결정").
 */
describe.skipIf(!BENCH)('50k-card home and study queue benchmark', () => {
  const REGRESSION_LIMIT_MS = 1000;

  it('logs measured medians and stays under loose regression bounds', async () => {
    const { db } = await seedData(LARGE_SEED);
    const totalCards =
      LARGE_SEED.decks *
      (LARGE_SEED.review +
        LARGE_SEED.learning +
        LARGE_SEED.newCards +
        LARGE_SEED.suspended +
        LARGE_SEED.buried);
    expect(await db.card.count()).toBe(totalCards);

    // Warm up Intl/day helpers and the IndexedDB connection before timing.
    await buildQueueForTarget(db, {
      target: { deckId: 'deck-0-0' },
      now: NOW,
      seed: 1
    });

    const homeRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      await reloadHomeAt(NOW);
      homeRuns.push(performance.now() - started);
    }
    assertHomeSummaries(LARGE_SEED);

    const deckCounts = expectedDeckCounts(LARGE_SEED);
    const deckRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const deckQueue = await buildQueueForTarget(db, {
        target: { deckId: 'deck-0-0' },
        now: NOW,
        seed: 1
      });
      deckRuns.push(performance.now() - started);
      expect(deckQueue.counts).toEqual({
        learningToday: deckCounts.learningCount,
        dayLearning: 0,
        reviews: deckCounts.reviewCount,
        new: deckCounts.newCount
      });
      expect(deckQueue.cardIds).toHaveLength(deckCounts.total);
    }

    const groupCounts = expectedGroupCounts(LARGE_SEED);
    const groupRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const groupQueue = await buildQueueForTarget(db, {
        target: { groupName: 'group-0' },
        now: NOW,
        seed: 1
      });
      groupRuns.push(performance.now() - started);
      expect(groupQueue.counts).toEqual({
        learningToday: groupCounts.learningCount,
        dayLearning: 0,
        reviews: groupCounts.reviewCount,
        new: groupCounts.newCount
      });
      expect(groupQueue.cardIds).toHaveLength(groupCounts.total);
    }

    const homeMedian = median(homeRuns);
    const deckMedian = median(deckRuns);
    const groupMedian = median(groupRuns);
    console.info(
      `[DIMS_BENCH] 50k cards / ${LARGE_SEED.decks} decks (fake-indexeddb): ` +
        `home=${homeMedian.toFixed(1)}ms groupQueue=${groupMedian.toFixed(1)}ms ` +
        `deckQueue=${deckMedian.toFixed(1)}ms`
    );
    expect(homeMedian).toBeLessThanOrEqual(REGRESSION_LIMIT_MS);
    expect(groupMedian).toBeLessThanOrEqual(REGRESSION_LIMIT_MS);
    expect(deckMedian).toBeLessThanOrEqual(REGRESSION_LIMIT_MS);
  }, 120_000);
});
