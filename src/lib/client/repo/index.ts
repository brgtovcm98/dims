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
import { dayStart } from '../../core/time/day.js';
import type { StudyCard, StudyNote } from '../../core/study/types.js';
import type { DimsDB } from '../db/dexie.js';
import { toStudyCard, toStudyDeck, toStudyNote, toStudySettings } from '../db/mappers.js';
import type { DeckRow, ReviewLogRow, ReviewUndoRow, SettingsRow } from '../db/tables.js';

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

/** Media referenced by today's queue cards, used for offline prefetch (F 2절). */
export async function collectTodayQueueMediaShas(
  db: DimsDB,
  now: number,
  seed = 1
): Promise<string[]> {
  const decks = (await db.deck.toArray()).filter((deck) => deck.deleted_at === null);
  const queues = await buildQueuesForTargets(db, {
    targets: decks.map((deck) => ({ deckId: deck.id })),
    now,
    seed,
    preloaded: { deckRows: decks }
  });
  const cardIds = new Set<string>();
  for (const queue of queues) {
    for (const id of queue.cardIds) cardIds.add(id);
  }

  const notes = new Map((await db.note.toArray()).map((note) => [note.id, note]));
  const cards = await db.card.bulkGet([...cardIds]);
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
