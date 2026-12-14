import 'fake-indexeddb/auto';
import { afterAll, describe, expect, it } from 'vitest';
import { getDimsDB, type CardRow, type DeckRow, type NoteRow } from '#lib/client/index.js';
import { defaultSettingsRow, INITIAL_SYNC_STATE } from '#lib/client/db/mappers.js';
import { buildQueueForTarget } from '#lib/client/repo/index.js';
import { State } from 'ts-fsrs';
import { homeState } from './home.svelte.js';

const DECKS = 250;
const GROUPS = 10;
const CARDS_PER_DECK = 200;
const TOTAL_CARDS = DECKS * CARDS_PER_DECK;
const REVIEW = 80;
const LEARNING = 20;
const NEW = 80;
const SUSPENDED = 10;
const DAY = 86_400_000;
const BENCH = process.env.DIMS_BENCH === '1';

interface SeedSummary {
  db: ReturnType<typeof getDimsDB>;
  now: number;
}

async function seedFiftyThousand(): Promise<SeedSummary> {
  const now = Date.now();
  const db = getDimsDB();
  await db.delete();
  await db.open();

  const settings = {
    ...defaultSettingsRow(now),
    timezone: 'UTC',
    day_start_hour: 0,
    new_per_day: 20,
    reviews_per_day: 200
  };

  const decks: DeckRow[] = [];
  const notes: NoteRow[] = [];
  const cards: CardRow[] = [];

  let noteSeq = 0;
  for (let groupIndex = 0; groupIndex < GROUPS; groupIndex += 1) {
    for (let deckIndex = 0; deckIndex < DECKS / GROUPS; deckIndex += 1) {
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

      for (let offset = 0; offset < CARDS_PER_DECK; offset += 1) {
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
          source: 'manual',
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

        if (offset < REVIEW) {
          state = State.Review;
          dueAt = now - 2 * DAY;
        } else if (offset < REVIEW + LEARNING) {
          state = State.Learning;
          dueAt = now - 5 * 60_000;
        } else if (offset < REVIEW + LEARNING + NEW) {
          state = State.New;
        } else if (offset < REVIEW + LEARNING + NEW + SUSPENDED) {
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

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

describe('50k-card home and study queue benchmark', () => {
  let seeded: SeedSummary | undefined;

  afterAll(async () => {
    if (seeded) await seeded.db.delete();
  });

  it('keeps counts correct and meets the timing goals when DIMS_BENCH=1', async () => {
    seeded = await seedFiftyThousand();
    const { db } = seeded;
    expect(await db.card.count()).toBe(TOTAL_CARDS);

    // Warm up Intl/day helpers and the IndexedDB connection before timing.
    await buildQueueForTarget(db, {
      target: { deckId: 'deck-0-0' },
      now: Date.now(),
      seed: 1
    });

    const homeRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      await homeState.reload();
      homeRuns.push(performance.now() - started);
    }

    const home = homeState;
    expect(home.error).toBe('');
    expect(home.decks).toHaveLength(DECKS);
    expect(home.groups).toHaveLength(GROUPS);
    for (const deck of home.decks) {
      expect(deck).toMatchObject({
        newCount: 20,
        learningCount: LEARNING,
        reviewCount: REVIEW,
        total: 20 + LEARNING + REVIEW,
        done: false
      });
    }
    for (const group of home.groups) {
      expect(group).toMatchObject({
        newCount: 0,
        learningCount: (DECKS / GROUPS) * LEARNING,
        reviewCount: 200,
        total: (DECKS / GROUPS) * LEARNING + 200
      });
    }
    expect(home.today).toEqual({ reviewed: 0, studyMs: 0, retention: null });
    expect(home.limitWarning).toBe(true);

    const deckRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const deckQueue = await buildQueueForTarget(db, {
        target: { deckId: 'deck-0-0' },
        now: Date.now(),
        seed: 1
      });
      deckRuns.push(performance.now() - started);
      expect(deckQueue.counts).toEqual({
        learningToday: LEARNING,
        dayLearning: 0,
        reviews: REVIEW,
        new: 20
      });
      expect(deckQueue.cardIds).toHaveLength(LEARNING + REVIEW + 20);
    }

    const groupRuns: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const groupQueue = await buildQueueForTarget(db, {
        target: { groupName: 'group-0' },
        now: Date.now(),
        seed: 1
      });
      groupRuns.push(performance.now() - started);
      expect(groupQueue.counts).toEqual({
        learningToday: (DECKS / GROUPS) * LEARNING,
        dayLearning: 0,
        reviews: 200,
        new: 0
      });
      expect(groupQueue.cardIds).toHaveLength((DECKS / GROUPS) * LEARNING + 200);
    }

    const homeMedian = median(homeRuns);
    const deckMedian = median(deckRuns);
    const groupMedian = median(groupRuns);
    if (BENCH) {
      console.info(
        `[DIMS_BENCH] 50k cards / ${DECKS} decks: home=${homeMedian.toFixed(1)}ms ` +
          `groupQueue=${groupMedian.toFixed(1)}ms deckQueue=${deckMedian.toFixed(1)}ms`
      );
      expect(homeMedian).toBeLessThanOrEqual(200);
      expect(groupMedian).toBeLessThanOrEqual(200);
      expect(deckMedian).toBeLessThanOrEqual(100);
    }
  }, 120_000);
});
