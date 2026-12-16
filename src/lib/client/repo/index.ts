/**
 * IndexedDB read helpers used by screens and sync (J 3·4절).
 *
 * `core/repo.ts` does not exist yet; this module is the M2 read surface and a
 * candidate for extracting into the shared repo interface later.
 */
import {
  buildQueues,
  type QueueLog,
  type QueueResult,
  type QueueTarget
} from '../../core/queue/build.js';
import { dayEnd, dayStart } from '../../core/time/day.js';
import type {
  QueueCardInput,
  QueueNoteInput,
  StudyCard,
  StudyNote
} from '../../core/study/types.js';
import type { DimsDB } from '../db/dexie.js';
import { toStudyCard, toStudyDeck, toStudyNote, toStudySettings } from '../db/mappers.js';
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
  cards: StudyCard[];
  notes: StudyNote[];
}

export interface QueuePreload {
  settingsRow?: SettingsRow;
  deckRows?: DeckRow[];
  /** Any log range containing today (home already reads 30 days for retention). */
  logRows?: ReviewLogRow[];
  undoRows?: ReviewUndoRow[];
}

export interface QueueTargetsOptions {
  targets: QueueTarget[];
  now: number;
  seed: number;
  preloaded?: QueuePreload;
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
 * Loads cards and notes per active deck. Single-deck and group targets use
 * indexed lookups: the compound `[deck_id+suspended+state+due_at]` range keeps
 * suspended cards and other decks out of the scan (J 3절, I 3절); rules like
 * buried/deleted/note status stay in `core/queue`.
 *
 * Exception for the home screen: when every active deck is a target, the
 * whole-scope table scan (one read per table) is cheaper than hundreds of
 * per-deck index lookups. This exception is recorded in I/J. Either way each
 * deck partition is sorted by card ID so `core/queue` receives the same
 * deterministic input order on all paths.
 */
async function loadDeckPartitions(
  db: DimsDB,
  activeDecks: DeckRow[],
  scanAllDecks: boolean
): Promise<Map<string, DeckPartition>> {
  if (scanAllDecks) {
    const [cardRows, noteRows] = await Promise.all([db.card.toArray(), db.note.toArray()]);
    const partitions = new Map<string, DeckPartition>(
      activeDecks.map((deck) => [deck.id, { cards: [], notes: [] }])
    );
    for (const row of cardRows) {
      if (row.deleted_at !== null || row.suspended !== 0) continue;
      const partition = partitions.get(row.deck_id);
      if (!partition) continue;
      partition.cards.push(toStudyCard(row));
    }
    for (const row of noteRows) {
      if (row.deleted_at !== null || row.status !== 'active') continue;
      const partition = partitions.get(row.deck_id);
      if (!partition) continue;
      partition.notes.push(toStudyNote(row));
    }
    for (const partition of partitions.values()) {
      partition.cards.sort(compareCardIds);
    }
    return partitions;
  }

  const entries = await Promise.all(
    activeDecks.map(async (deck) => {
      const [cardRows, noteRows] = await Promise.all([
        db.card
          .where('[deck_id+suspended+state+due_at]')
          .between(
            [deck.id, 0, -Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER],
            [deck.id, 0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
          )
          .toArray(),
        db.note.where('deck_id').equals(deck.id).toArray()
      ]);
      return [
        deck.id,
        {
          cards: cardRows
            .filter((row) => row.deleted_at === null)
            .map(toStudyCard)
            .sort(compareCardIds),
          notes: noteRows
            .filter((row) => row.deleted_at === null && row.status === 'active')
            .map(toStudyNote)
        }
      ] as const;
    })
  );
  return new Map(entries);
}

export function toQueueLogs(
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

  const [deckRows, logRows, undoRows] = await Promise.all([
    preloaded?.deckRows ?? db.deck.toArray(),
    preloaded?.logRows ?? db.review_log.where('review_time').aboveOrEqual(start).toArray(),
    preloaded?.undoRows ?? db.review_undo.toArray()
  ]);

  const activeDecks = deckRows.filter((deck) => deck.deleted_at === null);
  const deckTargetIds = new Set(
    options.targets
      .filter((target): target is { deckId: string } => 'deckId' in target)
      .map((target) => target.deckId)
  );
  const scanAllDecks =
    activeDecks.length >= 8 && activeDecks.every((deck) => deckTargetIds.has(deck.id));
  const partitions = await loadDeckPartitions(db, activeDecks, scanAllDecks);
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

    const cards: StudyCard[] = [];
    const notes: StudyNote[] = [];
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

export interface QueueSummary {
  counts: QueueResult['counts'];
  dueReviews: number;
  remaining: QueueResult['remaining'];
  limitReached: QueueResult['limitReached'];
  /** Number of cards left in the queue (equivalent to `cardIds.length`). */
  total: number;
}

const INDEX_MIN = -Number.MAX_SAFE_INTEGER;
const INDEX_MAX = Number.MAX_SAFE_INTEGER;
const COMPOUND_CARD_INDEX = '[deck_id+suspended+state+due_at]';

interface IndexedPartition {
  cards: QueueCardInput[];
  notes: QueueNoteInput[];
}

/**
 * Rows the queue excludes regardless of state: soft-deleted cards, cards
 * buried into the future, and cards whose note is deleted or not active.
 * Active notes come from the `status` index keys plus the tombstone key set,
 * so no note rows or per-note card lookups are needed.
 */
async function loadIndexedExclusions(
  db: DimsDB,
  now: number
): Promise<{ excludedCards: Map<string, CardRow>; activeNoteIds: Set<string> }> {
  const deletedCardsP = db.card.where('deleted_at').aboveOrEqual(0).toArray();
  const futureBuriedP = db.card.where('buried_until').above(now).toArray();
  const activeNoteKeysP = db.note.where('status').equals('active').primaryKeys();
  const deletedNoteKeysP = db.note.where('deleted_at').aboveOrEqual(0).primaryKeys();
  const [deletedCards, futureBuried, activeNoteKeys, deletedNoteKeys] = await Promise.all([
    deletedCardsP,
    futureBuriedP,
    activeNoteKeysP,
    deletedNoteKeysP
  ]);
  const deletedNoteIds = new Set(deletedNoteKeys.map((key) => String(key)));
  const activeNoteIds = new Set<string>();
  for (const key of activeNoteKeys) {
    const id = String(key);
    if (!deletedNoteIds.has(id)) activeNoteIds.add(id);
  }
  const excludedCards = new Map<string, CardRow>();
  for (const row of deletedCards) excludedCards.set(row.id, row);
  for (const row of futureBuried) excludedCards.set(row.id, row);
  return { excludedCards, activeNoteIds };
}

function compareIndexedCards(left: QueueCardInput, right: QueueCardInput): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function minimalCardFromRow(row: CardRow, noteId: string): QueueCardInput {
  return {
    id: row.id,
    noteId,
    deckId: row.deck_id,
    cardOrd: row.card_ord,
    state: row.state as QueueCardInput['state'],
    dueAt: row.due_at,
    step: row.step,
    suspended: false,
    buriedUntil: row.buried_until,
    deletedAt: null
  };
}

/**
 * Builds queue inputs for many targets without reading every card and note
 * row (J 3절). Only New, Learning/Relearning and Review cards due before the
 * end of today are read from the compound index, and deletions/burials come
 * from their indexes; notes are reduced to active ID keys instead of rows.
 */
async function buildIndexedQueuesForTargets(
  db: DimsDB,
  options: QueueTargetsOptions
): Promise<QueueResult[]> {
  const preloaded = options.preloaded;
  const settingsRow = preloaded?.settingsRow ?? (await getSettings(db));
  if (!settingsRow) throw new Error('settings row is missing');
  const settings = toStudySettings(settingsRow);
  const start = dayStart(options.now, settings.timezone, settings.dayStartHour);
  const end = dayEnd(options.now, settings.timezone, settings.dayStartHour);

  const [deckRows, logRows, undoRows] = await Promise.all([
    preloaded?.deckRows ?? db.deck.toArray(),
    preloaded?.logRows ?? db.review_log.where('review_time').aboveOrEqual(start).toArray(),
    preloaded?.undoRows ?? db.review_undo.toArray()
  ]);
  const activeDecks = deckRows.filter((deck) => deck.deleted_at === null);
  const neededDeckIds = new Set<string>();
  for (const target of options.targets) {
    for (const deck of activeDecks) {
      if ('deckId' in target ? deck.id === target.deckId : deck.group_name === target.groupName) {
        neededDeckIds.add(deck.id);
      }
    }
  }
  const { excludedCards, activeNoteIds } =
    neededDeckIds.size > 0
      ? await loadIndexedExclusions(db, options.now)
      : { excludedCards: new Map<string, CardRow>(), activeNoteIds: new Set<string>() };

  const neededDecks = activeDecks.filter((deck) => neededDeckIds.has(deck.id));
  const deckEntries = await Promise.all(
    neededDecks.map(async (deck) => {
      const dummyNoteId = `__active_note__:${deck.id}`;
      const [newRows, learningRows, relearningRows, reviewRows] = await Promise.all([
        db.card
          .where(COMPOUND_CARD_INDEX)
          .between([deck.id, 0, 0, INDEX_MIN], [deck.id, 0, 0, INDEX_MAX])
          .toArray(),
        db.card
          .where(COMPOUND_CARD_INDEX)
          .between([deck.id, 0, 1, INDEX_MIN], [deck.id, 0, 1, INDEX_MAX])
          .toArray(),
        db.card
          .where(COMPOUND_CARD_INDEX)
          .between([deck.id, 0, 3, INDEX_MIN], [deck.id, 0, 3, INDEX_MAX])
          .toArray(),
        db.card
          .where(COMPOUND_CARD_INDEX)
          .between([deck.id, 0, 2, INDEX_MIN], [deck.id, 0, 2, end], true, false)
          .toArray()
      ]);

      const cards: QueueCardInput[] = [];
      const noteIdsForNew = new Set<string>();
      for (const row of newRows) {
        if (
          row.deleted_at !== null ||
          excludedCards.has(row.id) ||
          !activeNoteIds.has(row.note_id)
        ) {
          continue;
        }
        noteIdsForNew.add(row.note_id);
        cards.push(minimalCardFromRow(row, row.note_id));
      }
      for (const row of [...learningRows, ...relearningRows]) {
        if (
          row.deleted_at !== null ||
          excludedCards.has(row.id) ||
          !activeNoteIds.has(row.note_id)
        ) {
          continue;
        }
        cards.push(minimalCardFromRow(row, dummyNoteId));
      }
      for (const row of reviewRows) {
        if (
          row.deleted_at !== null ||
          excludedCards.has(row.id) ||
          !activeNoteIds.has(row.note_id)
        ) {
          continue;
        }
        cards.push(minimalCardFromRow(row, dummyNoteId));
      }
      cards.sort(compareIndexedCards);
      const notes: QueueNoteInput[] = [
        { id: dummyNoteId, deckId: deck.id, status: 'active', deletedAt: null }
      ];
      for (const noteId of noteIdsForNew) {
        notes.push({ id: noteId, deckId: deck.id, status: 'active', deletedAt: null });
      }
      return [deck.id, { cards, notes }] as const;
    })
  );
  const partitions = new Map<string, IndexedPartition>(deckEntries);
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
      cards.push(...partition.cards);
      notes.push(...partition.notes);
    }
    cards.sort(compareIndexedCards);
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

/**
 * Home deck/group summary from index-based queue inputs. The returned counts,
 * limits and dueReviews match `buildQueuesForTargets`; `total` replaces the
 * full cardIds list for the home screen.
 */
export async function summarizeQueuesForTargets(
  db: DimsDB,
  options: QueueTargetsOptions
): Promise<QueueSummary[]> {
  const queues = await buildIndexedQueuesForTargets(db, options);
  return queues.map((queue) => ({
    counts: queue.counts,
    dueReviews: queue.dueReviews,
    remaining: queue.remaining,
    limitReached: queue.limitReached,
    total: queue.cardIds.length
  }));
}

/** Media referenced by today's queue cards, used for offline prefetch (F 2절). */
export async function collectTodayQueueMediaShas(
  db: DimsDB,
  now: number,
  seed = 1
): Promise<string[]> {
  const decks = (await db.deck.toArray()).filter((deck) => deck.deleted_at === null);
  if (decks.length === 0) return [];
  const queues = await buildIndexedQueuesForTargets(db, {
    targets: decks.map((deck) => ({ deckId: deck.id })),
    now,
    seed,
    preloaded: { deckRows: decks }
  });
  const cardIds = new Set<string>();
  for (const queue of queues) {
    for (const id of queue.cardIds) cardIds.add(id);
  }
  if (cardIds.size === 0) return [];

  const cards = await db.card.bulkGet([...cardIds]);
  const noteIds = new Set<string>();
  for (const card of cards) {
    if (card) noteIds.add(card.note_id);
  }
  const noteRows = await db.note.bulkGet([...noteIds]);
  const notes = new Map<string, NoteRow>();
  for (const note of noteRows) {
    if (note) notes.set(note.id, note);
  }
  const shas = new Set<string>();
  for (const card of cards) {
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
