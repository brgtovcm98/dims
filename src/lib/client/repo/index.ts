/**
 * IndexedDB read helpers used by screens and sync (J 3·4절).
 *
 * `core/repo.ts` does not exist yet; this module is the M2 read surface and a
 * candidate for extracting into the shared repo interface later.
 */
import { buildQueue, type QueueResult, type QueueTarget } from '../../core/queue/build.js';
import { dayStart } from '../../core/time/day.js';
import type { DimsDB } from '../db/dexie.js';
import { toStudyCard, toStudyDeck, toStudyNote, toStudySettings } from '../db/mappers.js';
import type { SettingsRow } from '../db/tables.js';

export async function getSettings(db: DimsDB): Promise<SettingsRow | null> {
  return (await db.settings.get('singleton')) ?? null;
}

export async function buildQueueForTarget(
  db: DimsDB,
  options: { target: QueueTarget; now: number; seed: number }
): Promise<QueueResult> {
  const settingsRow = await getSettings(db);
  if (!settingsRow) throw new Error('settings row is missing');
  const settings = toStudySettings(settingsRow);
  const [deckRows, noteRows, cardRows, logRows, undoRows] = await Promise.all([
    db.deck.toArray(),
    db.note.toArray(),
    db.card.toArray(),
    db.review_log
      .where('review_time')
      .aboveOrEqual(dayStart(options.now, settings.timezone, settings.dayStartHour))
      .toArray(),
    db.review_undo.toArray()
  ]);

  // C 8절: undone reviews do not count against the daily limits, matching the
  // server queue (`service/study/queue.ts`).
  const undoneIds = new Set(undoRows.map((row) => row.review_id));

  return buildQueue({
    cards: cardRows.map(toStudyCard),
    notes: noteRows.map(toStudyNote),
    decks: deckRows.map(toStudyDeck),
    settings,
    logsToday: logRows
      .filter((row) => !undoneIds.has(row.id))
      .map((row) => ({
        cardId: row.card_id,
        kind: row.kind,
        stateBefore: row.state_before
      })),
    now: options.now,
    seed: options.seed,
    target: options.target
  });
}

/** Media referenced by today's queue cards, used for offline prefetch (F 2절). */
export async function collectTodayQueueMediaShas(
  db: DimsDB,
  now: number,
  seed = 1
): Promise<string[]> {
  const decks = (await db.deck.toArray()).filter((deck) => deck.deleted_at === null);
  const cardIds = new Set<string>();
  for (const deck of decks) {
    const queue = await buildQueueForTarget(db, {
      target: { deckId: deck.id },
      now,
      seed
    });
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

export async function countActiveRows(
  db: DimsDB
): Promise<{ deck: number; note: number; card: number; note_tag: number }> {
  const [deck, note, card, noteTag] = await Promise.all([
    db.deck.filter((row) => row.deleted_at === null).count(),
    db.note.filter((row) => row.deleted_at === null).count(),
    db.card.filter((row) => row.deleted_at === null).count(),
    db.note_tag.filter((row) => row.deleted_at === null).count()
  ]);
  return { deck, note, card, note_tag: noteTag };
}
