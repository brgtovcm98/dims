/**
 * IndexedDB read helpers used by screens and sync (J 3·4절).
 *
 * `core/repo.ts` does not exist yet; this module is the M2 read surface and a
 * candidate for extracting into the shared repo interface later.
 */
import { State } from 'ts-fsrs';
import {
  buildQueues,
  type QueueLog,
  type QueueResult,
  type QueueTarget
} from '../../core/queue/build.js';
import { dayStart, nextDayStart } from '../../core/time/day.js';
import type { CardStateValue, QueueCardInput, QueueNoteInput } from '../../core/study/types.js';
import type { DimsDB } from '../db/dexie.js';
import { toStudyDeck, toStudySettings } from '../db/mappers.js';
import type {
  CardRow,
  DeckRow,
  NoteRow,
  ReviewLogRow,
  ReviewUndoRow,
  SettingsRow
} from '../db/tables.js';

export async function getSettings(db: DimsDB): Promise<SettingsRow | null> {
  return (await db.settings.get('singleton')) ?? null;
}

export interface TodaySummary {
  reviewed: number;
  studyMs: number;
  again: number;
  retention: number | null;
}

/**
 * Today's study summary from review logs (H P02·P03, C 10절). Home and the
 * study completion card both use this so their numbers come from one source.
 * Undone reviews are excluded from counts, time, Again and retention.
 */
export function summarizeReviewLogs(
  logRows: ReviewLogRow[],
  undoRows: ReviewUndoRow[],
  start: number
): TodaySummary {
  const undone = new Set(undoRows.map((row) => row.review_id));
  const todayLogs = logRows.filter((log) => log.review_time >= start && !undone.has(log.id));
  const todayReviews = todayLogs.filter((log) => log.kind === 'review');
  const retentionLogs = logRows.filter(
    (log) => log.kind === 'review' && log.state_before === 2 && !undone.has(log.id)
  );
  return {
    reviewed: todayReviews.length,
    studyMs: todayLogs.reduce((totalMs, log) => totalMs + log.duration_ms, 0),
    again: todayReviews.filter((log) => log.rating === 1).length,
    retention:
      retentionLogs.length === 0
        ? null
        : retentionLogs.filter((log) => log.rating !== 1).length / retentionLogs.length
  };
}

interface DeckPartition {
  cards: QueueCardInput[];
  notes: QueueNoteInput[];
}

export interface QueuePreload {
  settingsRow?: SettingsRow;
  deckRows?: DeckRow[];
  /** Any log range containing today (home already reads 30 days for retention). */
  logRows?: ReviewLogRow[];
  undoRows?: ReviewUndoRow[];
}

export interface QueueReadOptions {
  /** Aborts long reads between chunks (background media prefetch). */
  signal?: AbortSignal;
  /** Yields to the browser between read chunks (background media prefetch). */
  yieldTo?: () => Promise<void>;
}

export interface QueueTargetsOptions extends QueueReadOptions {
  targets: QueueTarget[];
  now: number;
  seed: number;
  preloaded?: QueuePreload;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  const error = new Error('Aborted');
  error.name = 'AbortError';
  throw error;
}

async function loadDeckRowsForTarget(
  db: DimsDB,
  target: QueueTarget,
  preloaded: QueuePreload | undefined
): Promise<DeckRow[]> {
  if (preloaded?.deckRows) return preloaded.deckRows;
  if ('deckId' in target) {
    const row = await db.deck.get(target.deckId);
    return row ? [row] : [];
  }
  return db.deck.where('group_name').equals(target.groupName).toArray();
}

/** Same ordering as IndexedDB primary-key string comparison (card IDs). */
function compareCardIds(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/**
 * Loads the queue inputs for the active decks that at least one target needs.
 *
 * Cards are narrowed with the `[deck_id+suspended+state+due_at]` index to the
 * states `core/queue` can use: every active New/Learning/Relearning card and
 * Review cards due before today's end (C 4절, J 3절). Deleted, suspended and
 * still-buried cards are dropped, then only the notes referenced by those
 * cards are read. Card lists are sorted by card ID so `core/queue` receives the
 * same deterministic input order as a full-table scan (J 8절).
 */
async function loadDeckPartitions(
  db: DimsDB,
  activeDecks: DeckRow[],
  now: number,
  end: number,
  options: QueueReadOptions = {}
): Promise<Map<string, DeckPartition>> {
  const partitions = new Map<string, DeckPartition>(
    activeDecks.map((deck) => [deck.id, { cards: [], notes: [] }])
  );
  if (activeDecks.length === 0) return partitions;

  const { signal, yieldTo } = options;
  const minDue = -Number.MAX_SAFE_INTEGER;
  const maxDue = Number.MAX_SAFE_INTEGER;
  const deckChunk = yieldTo === undefined ? activeDecks.length : 4;
  const noteIds = new Set<string>();

  for (let offset = 0; offset < activeDecks.length; offset += deckChunk) {
    throwIfAborted(signal);
    const decks = activeDecks.slice(offset, offset + deckChunk);
    const cardsByDeck = await Promise.all(
      decks.map(async (deck) => {
        const index = db.card.where('[deck_id+suspended+state+due_at]');
        const allDue = (state: CardStateValue) =>
          index
            .between([deck.id, 0, state, minDue], [deck.id, 0, state, maxDue], true, true)
            .toArray();
        const [newRows, learningRows, relearningRows, reviewRows] = await Promise.all([
          allDue(State.New),
          allDue(State.Learning),
          allDue(State.Relearning),
          index
            .between(
              [deck.id, 0, State.Review, minDue],
              [deck.id, 0, State.Review, end],
              true,
              false
            )
            .toArray()
        ]);
        return [deck.id, [...newRows, ...learningRows, ...relearningRows, ...reviewRows]] as const;
      })
    );
    throwIfAborted(signal);

    for (const [deckId, rows] of cardsByDeck) {
      const partition = partitions.get(deckId);
      if (!partition) continue;
      for (const row of rows) {
        if (row.deleted_at !== null || row.suspended !== 0) continue;
        if (row.buried_until !== null && row.buried_until > now) continue;
        partition.cards.push({
          id: row.id,
          noteId: row.note_id,
          deckId: row.deck_id,
          cardOrd: row.card_ord,
          state: row.state as CardStateValue,
          dueAt: row.due_at,
          step: row.step,
          suspended: false,
          buriedUntil: row.buried_until,
          deletedAt: null
        });
        noteIds.add(row.note_id);
      }
      partition.cards.sort(compareCardIds);
    }

    const hasMoreDecks = offset + decks.length < activeDecks.length;
    if (hasMoreDecks && yieldTo) await yieldTo();
  }

  if (noteIds.size === 0) return partitions;
  const ids = [...noteIds];
  const noteChunk = yieldTo === undefined ? ids.length : 2000;
  for (let offset = 0; offset < ids.length; offset += noteChunk) {
    throwIfAborted(signal);
    const rows = await db.note.bulkGet(ids.slice(offset, offset + noteChunk));
    throwIfAborted(signal);
    for (const row of rows) {
      if (!row || row.deleted_at !== null || row.status !== 'active') continue;
      const partition = partitions.get(row.deck_id);
      if (!partition) continue;
      partition.notes.push({
        id: row.id,
        deckId: row.deck_id,
        status: row.status,
        deletedAt: null
      });
    }
    const hasMoreNotes = offset + noteChunk < ids.length;
    if (hasMoreNotes && yieldTo) await yieldTo();
  }
  return partitions;
}

function toQueueLogs(
  logRows: ReviewLogRow[],
  undoRows: ReviewUndoRow[],
  start: number
): QueueLog[] {
  // C 8절: undone reviews do not count against the daily limits, matching the
  // server queue (`service/study/queue.ts`).
  const undone = new Set(undoRows.map((row) => row.review_id));
  const logs: QueueLog[] = [];
  for (const row of logRows) {
    if (row.review_time < start || undone.has(row.id)) continue;
    logs.push({
      cardId: row.card_id,
      kind: row.kind,
      stateBefore: row.state_before
    });
  }
  return logs;
}

/**
 * Builds queues for many targets (home: every deck + every group) from one
 * snapshot. Cards and notes are read once per active deck and partitioned, so
 * the cost is O(total cards), not O(targets × cards). Every target receives
 * cards sorted by card ID (matching the previous full-table primary-key order)
 * so same-seed shuffle results are independent of the loading path. Returning
 * results by index matches `options.targets`.
 */
export async function buildQueuesForTargets(
  db: DimsDB,
  options: QueueTargetsOptions
): Promise<QueueResult[]> {
  const preloaded = options.preloaded;
  const settingsRow = preloaded?.settingsRow ?? (await getSettings(db));
  if (!settingsRow) throw new Error('settings row is missing');
  const settings = toStudySettings(settingsRow);
  const start = dayStart(options.now, settings.timezone, settings.dayStartHour);
  const end = nextDayStart(options.now, settings.timezone, settings.dayStartHour);

  throwIfAborted(options.signal);
  const [deckRows, logRows, undoRows] = await Promise.all([
    preloaded?.deckRows ?? db.deck.toArray(),
    preloaded?.logRows ?? db.review_log.where('review_time').aboveOrEqual(start).toArray(),
    preloaded?.undoRows ?? db.review_undo.toArray()
  ]);
  throwIfAborted(options.signal);

  const activeDecks = deckRows.filter((deck) => deck.deleted_at === null);
  const neededDeckIds = new Set<string>();
  const activeById = new Map(activeDecks.map((deck) => [deck.id, deck]));
  for (const target of options.targets) {
    if ('deckId' in target) {
      if (activeById.has(target.deckId)) neededDeckIds.add(target.deckId);
    } else {
      for (const deck of activeDecks) {
        if (deck.group_name === target.groupName) neededDeckIds.add(deck.id);
      }
    }
  }
  const partitions = await loadDeckPartitions(
    db,
    activeDecks.filter((deck) => neededDeckIds.has(deck.id)),
    options.now,
    end,
    options
  );
  const logsToday = toQueueLogs(logRows, undoRows, start);

  const batchTargets = options.targets.map((target) => {
    const targetDecks = activeDecks.filter((deck) =>
      'deckId' in target ? deck.id === target.deckId : deck.group_name === target.groupName
    );

    if (targetDecks.length === 1) {
      const partition = partitions.get(targetDecks[0].id);
      return {
        cards: partition?.cards ?? [],
        notes: partition?.notes ?? [],
        decks: targetDecks.map(toStudyDeck),
        target
      };
    }

    const cards: QueueCardInput[] = [];
    const notes: QueueNoteInput[] = [];
    for (const deck of targetDecks) {
      const partition = partitions.get(deck.id);
      if (!partition) continue;
      for (const card of partition.cards) cards.push(card);
      for (const note of partition.notes) notes.push(note);
    }
    cards.sort(compareCardIds);
    return { cards, notes, decks: targetDecks.map(toStudyDeck), target };
  });

  return buildQueues({
    settings,
    logsToday,
    now: options.now,
    seed: options.seed,
    targets: batchTargets
  });
}

export async function buildQueueForTarget(
  db: DimsDB,
  options: { target: QueueTarget; now: number; seed: number; preloaded?: QueuePreload }
): Promise<QueueResult> {
  const deckRows = await loadDeckRowsForTarget(db, options.target, options.preloaded);
  const preloaded: QueuePreload = { ...options.preloaded, deckRows };
  const [queue] = await buildQueuesForTargets(db, {
    targets: [options.target],
    now: options.now,
    seed: options.seed,
    preloaded
  });
  return queue;
}

/** Options for background media prefetch reads (F 2절). */
export type CollectQueueMediaOptions = QueueReadOptions;

/** Media referenced by today's queue cards, used for offline prefetch (F 2절). */
export async function collectTodayQueueMediaShas(
  db: DimsDB,
  now: number,
  seed = 1,
  options: CollectQueueMediaOptions = {}
): Promise<string[]> {
  const { signal, yieldTo } = options;
  throwIfAborted(signal);
  const deckRows = await db.deck.toArray();
  const decks = deckRows.filter((deck) => deck.deleted_at === null);
  const queues = await buildQueuesForTargets(db, {
    targets: decks.map((deck) => ({ deckId: deck.id })),
    now,
    seed,
    preloaded: { deckRows },
    ...(signal ? { signal } : {}),
    ...(yieldTo ? { yieldTo } : {})
  });
  throwIfAborted(signal);
  const cardIds = new Set<string>();
  for (const queue of queues) {
    for (const id of queue.cardIds) cardIds.add(id);
  }

  const orderedCardIds = [...cardIds];
  const cards: Array<CardRow | undefined> = [];
  const cardChunk = yieldTo === undefined ? orderedCardIds.length : 1500;
  for (let offset = 0; offset < orderedCardIds.length; offset += cardChunk) {
    throwIfAborted(signal);
    const rows = await db.card.bulkGet(orderedCardIds.slice(offset, offset + cardChunk));
    cards.push(...rows);
    const hasMoreCards = offset + cardChunk < orderedCardIds.length;
    if (hasMoreCards && yieldTo) await yieldTo();
  }
  throwIfAborted(signal);

  const noteIds = new Set<string>();
  for (const card of cards) {
    if (card) noteIds.add(card.note_id);
  }
  const notes = new Map<string, NoteRow>();
  const orderedNoteIds = [...noteIds];
  const noteChunk = yieldTo === undefined ? orderedNoteIds.length : 1500;
  for (let offset = 0; offset < orderedNoteIds.length; offset += noteChunk) {
    throwIfAborted(signal);
    const rows = await db.note.bulkGet(orderedNoteIds.slice(offset, offset + noteChunk));
    for (const note of rows) {
      if (note) notes.set(note.id, note);
    }
    const hasMoreNotes = offset + noteChunk < orderedNoteIds.length;
    if (hasMoreNotes && yieldTo) await yieldTo();
  }
  throwIfAborted(signal);

  const shas = new Set<string>();
  const scanChunk = yieldTo === undefined ? cards.length : 1500;
  for (let offset = 0; offset < cards.length; offset += scanChunk) {
    throwIfAborted(signal);
    const endIndex = Math.min(cards.length, offset + scanChunk);
    for (let index = offset; index < endIndex; index += 1) {
      const card = cards[index];
      if (!card) continue;
      const note = notes.get(card.note_id);
      if (!note) continue;
      for (const value of Object.values(note.fields)) {
        for (const match of value.matchAll(/\/media\/([0-9a-f]{64})/g)) {
          shas.add(match[1]);
        }
        for (const match of value.matchAll(/\[sound:([0-9a-f]{64})]/g)) {
          shas.add(match[1]);
        }
      }
    }
    if (endIndex < cards.length && yieldTo) await yieldTo();
  }
  return [...shas];
}

interface ActiveCountTable {
  count(): Promise<number>;
  where(index: string): {
    between(
      lower: number,
      upper: number,
      includeLower: boolean,
      includeUpper: boolean
    ): { count(): Promise<number> };
  };
}

async function countActive(table: ActiveCountTable): Promise<number> {
  // Active rows have deleted_at === null, which IndexedDB does not index.
  const [total, deleted] = await Promise.all([
    table.count(),
    table.where('deleted_at').between(0, Number.MAX_SAFE_INTEGER, true, true).count()
  ]);
  return total - deleted;
}

export async function countActiveRows(
  db: DimsDB
): Promise<{ deck: number; note: number; card: number; note_tag: number }> {
  const [deck, note, card, noteTag] = await Promise.all([
    countActive(db.deck),
    countActive(db.note),
    countActive(db.card),
    countActive(db.note_tag)
  ]);
  return { deck, note, card, note_tag: noteTag };
}
