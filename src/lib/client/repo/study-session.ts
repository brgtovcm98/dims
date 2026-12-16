/**
 * In-memory study session snapshot (C 4절, J 3·8절).
 *
 * A session reads the target deck/group cards, active notes, settings and
 * today's logs once. Ratings then update only the reviewed card, buried
 * siblings and the appended log before re-running `core/queue`, so the next
 * card matches a full IndexedDB reload without reading the deck again.
 */
import {
  buildQueue,
  type QueueLog,
  type QueueResult,
  type QueueTarget
} from '../../core/queue/build.js';
import type { StudyCard, StudyDeck, StudyNote, StudySettings } from '../../core/study/types.js';
import { dayStart } from '../../core/time/day.js';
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
import { summarizeReviewLogs, toQueueLogs, type TodaySummary } from './index.js';

const INDEX_MIN = -Number.MAX_SAFE_INTEGER;
const INDEX_MAX = Number.MAX_SAFE_INTEGER;
const COMPOUND_CARD_INDEX = '[deck_id+suspended+state+due_at]';

export interface StudySessionSnapshot {
  target: QueueTarget;
  now: number;
  start: number;
  settingsRow: SettingsRow;
  settings: StudySettings;
  /** Deck row for the header when the target is a single deck. */
  primaryDeck: DeckRow | null;
  decks: StudyDeck[];
  cards: StudyCard[];
  notes: StudyNote[];
  logsToday: QueueLog[];
  logRowsToday: ReviewLogRow[];
  undoRows: ReviewUndoRow[];
  cardRowsById: Map<string, CardRow>;
  noteRowsById: Map<string, NoteRow>;
  deckRowsById: Map<string, DeckRow>;
  cardIndexById: Map<string, number>;
}

export interface ReviewSessionUpdate {
  card: CardRow;
  buriedCards: CardRow[];
  log: ReviewLogRow;
}

function compareCards(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export async function loadStudySessionSnapshot(
  db: DimsDB,
  options: { target: QueueTarget; now: number }
): Promise<StudySessionSnapshot> {
  const settingsRow = await db.settings.get('singleton');
  if (!settingsRow) throw new Error('로컬 사본이 없습니다. 로그인해 주세요.');
  const settings = toStudySettings(settingsRow);
  const start = dayStart(options.now, settings.timezone, settings.dayStartHour);

  let deckRows: DeckRow[];
  let primaryDeck: DeckRow | null = null;
  if ('deckId' in options.target) {
    const row = await db.deck.get(options.target.deckId);
    deckRows = row ? [row] : [];
    primaryDeck = row ?? null;
  } else {
    deckRows = await db.deck.where('group_name').equals(options.target.groupName).toArray();
  }
  const targetDecks = deckRows.filter((deck) => {
    if (deck.deleted_at !== null) return false;
    return 'deckId' in options.target
      ? deck.id === options.target.deckId
      : deck.group_name === options.target.groupName;
  });

  const [logRowsToday, undoRows] = await Promise.all([
    db.review_log.where('review_time').aboveOrEqual(start).toArray(),
    db.review_undo.toArray()
  ]);

  const partitions = await Promise.all(
    targetDecks.map(async (deck) => {
      const [cardRowsRaw, noteRowsRaw] = await Promise.all([
        db.card
          .where(COMPOUND_CARD_INDEX)
          .between([deck.id, 0, INDEX_MIN, INDEX_MIN], [deck.id, 0, INDEX_MAX, INDEX_MAX])
          .toArray(),
        db.note.where('deck_id').equals(deck.id).toArray()
      ]);
      return {
        cardRows: cardRowsRaw.filter((row) => row.deleted_at === null),
        noteRows: noteRowsRaw.filter((row) => row.deleted_at === null && row.status === 'active')
      };
    })
  );

  const cards: StudyCard[] = [];
  const notes: StudyNote[] = [];
  const cardRowsById = new Map<string, CardRow>();
  const noteRowsById = new Map<string, NoteRow>();
  for (const partition of partitions) {
    for (const row of partition.cardRows) {
      cardRowsById.set(row.id, row);
      cards.push(toStudyCard(row));
    }
    for (const row of partition.noteRows) {
      noteRowsById.set(row.id, row);
      notes.push(toStudyNote(row));
    }
  }
  cards.sort(compareCards);

  return {
    target: options.target,
    now: options.now,
    start,
    settingsRow,
    settings,
    primaryDeck,
    decks: targetDecks.map(toStudyDeck),
    cards,
    notes,
    logsToday: toQueueLogs(logRowsToday, undoRows, start),
    logRowsToday,
    undoRows,
    cardRowsById,
    noteRowsById,
    deckRowsById: new Map(targetDecks.map((deck) => [deck.id, deck])),
    cardIndexById: new Map(cards.map((card, index) => [card.id, index]))
  };
}

export function buildStudySessionQueue(
  snapshot: StudySessionSnapshot,
  options: { now: number; seed: number }
): QueueResult {
  return buildQueue({
    cards: snapshot.cards,
    notes: snapshot.notes,
    decks: snapshot.decks,
    settings: snapshot.settings,
    logsToday: snapshot.logsToday,
    now: options.now,
    seed: options.seed,
    target: snapshot.target
  });
}

function replaceSnapshotCard(snapshot: StudySessionSnapshot, row: CardRow): void {
  const studyCard = toStudyCard(row);
  snapshot.cardRowsById.set(row.id, row);
  const existing = snapshot.cardIndexById.get(row.id);
  if (existing !== undefined) {
    snapshot.cards[existing] = studyCard;
    return;
  }
  snapshot.cards.push(studyCard);
  snapshot.cards.sort(compareCards);
  snapshot.cardIndexById = new Map(snapshot.cards.map((card, index) => [card.id, index]));
}

/**
 * Applies the result of one local rating to the snapshot. Only the reviewed
 * card, siblings buried in the same transaction and the appended log change.
 */
export function applyReviewToSnapshot(
  snapshot: StudySessionSnapshot,
  update: ReviewSessionUpdate
): void {
  replaceSnapshotCard(snapshot, update.card);
  for (const buried of update.buriedCards) {
    replaceSnapshotCard(snapshot, buried);
  }
  snapshot.logsToday.push({
    cardId: update.log.card_id,
    kind: update.log.kind,
    stateBefore: update.log.state_before
  });
  snapshot.logRowsToday.push(update.log);
}

export function summarizeSnapshotToday(snapshot: StudySessionSnapshot): TodaySummary {
  return summarizeReviewLogs(snapshot.logRowsToday, snapshot.undoRows, snapshot.start);
}

export function summarizeSnapshotFutureDue(
  snapshot: StudySessionSnapshot,
  now: number
): { futureDueAt: number | null; futureCount: number } {
  const activeDeckIds = new Set(snapshot.decks.map((deck) => deck.id));
  const activeNoteIds = new Set(snapshot.notes.map((note) => note.id));
  const windowEnd = snapshot.start + 86_400_000;
  let earliest: number | null = null;
  let upcoming = 0;
  for (const card of snapshot.cards) {
    if (card.deletedAt !== null || card.suspended) continue;
    if (!activeDeckIds.has(card.deckId) || !activeNoteIds.has(card.noteId)) continue;
    if (card.dueAt <= now) continue;
    if (card.dueAt < windowEnd) {
      upcoming += 1;
      if (earliest === null || card.dueAt < earliest) earliest = card.dueAt;
    }
  }
  return { futureDueAt: earliest, futureCount: upcoming };
}
