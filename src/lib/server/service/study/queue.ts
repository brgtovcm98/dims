import { and, eq, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import {
  buildQueue,
  buildQueues,
  type QueueResult,
  type QueueTarget
} from '../../../core/queue/build.js';
import { dayStart, nextDayStart } from '../../../core/time/day.js';
import { card, deck, note, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import type { CardStateValue, QueueCardInput, QueueNoteInput } from '../../../core/study/types.js';
import {
  toStudyCard,
  toStudyDeck,
  toStudyNote,
  toStudySettings,
  type StudyContext
} from './mappers.js';

/** Card ID ascending, matching the client queue input order (I 3절). */
function compareCardIds(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

interface RawConnection {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
}

function rawClientOf(db: StudyContext['db']): RawConnection {
  const client = (db as unknown as { $client?: RawConnection }).$client;
  if (!client) throw new Error('database client is not available');
  return client;
}

interface QueueCardRow {
  card_id: string;
  note_id: string;
  card_deck_id: string;
  card_ord: number;
  state: number;
  due_at: number;
  step: number;
  buried_until: number | null;
  note_deck_id: string;
}

/** Merges ID-sorted card lists without re-sorting the combined list. */
function mergeSortedCards(lists: ReadonlyArray<QueueCardInput[]>): QueueCardInput[] {
  let merged: QueueCardInput[] = [];
  for (const list of lists) {
    if (list.length === 0) continue;
    if (merged.length === 0) {
      merged = [...list];
      continue;
    }
    const next: QueueCardInput[] = [];
    let left = 0;
    let right = 0;
    while (left < merged.length && right < list.length) {
      if (compareCardIds(merged[left]!, list[right]!) <= 0) {
        next.push(merged[left]!);
        left += 1;
      } else {
        next.push(list[right]!);
        right += 1;
      }
    }
    while (left < merged.length) next.push(merged[left++]!);
    while (right < list.length) next.push(list[right++]!);
    merged = next;
  }
  return merged;
}

/**
 * Today's queue for one deck or group (C 4절, I 3절).
 *
 * Cards are narrowed by the `(deck_id, suspended, state, due_at)` index and
 * joined to active notes before `core/queue` runs, so an unrelated deck never
 * contributes rows to the scan even with 50k cards.
 */
export function getQueue(ctx: StudyContext, target: QueueTarget): QueueResult {
  const settingsRow = ctx.db.select().from(settings).get();
  if (!settingsRow) {
    throw new Error('settings row is missing');
  }

  const studySettings = toStudySettings(settingsRow);
  const start = dayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);
  const end = nextDayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);

  const logsToday = ctx.db
    .select({
      id: reviewLog.id,
      cardId: reviewLog.cardId,
      kind: reviewLog.kind,
      stateBefore: reviewLog.stateBefore
    })
    .from(reviewLog)
    .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
    .all();

  const undone = new Set(
    ctx.db
      .select({ id: reviewLog.id })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
      .all()
      .map((row) => row.id)
  );

  const targetDecks =
    'deckId' in target
      ? ctx.db
          .select()
          .from(deck)
          .where(and(eq(deck.id, target.deckId), isNull(deck.deletedAt)))
          .all()
      : ctx.db
          .select()
          .from(deck)
          .where(and(eq(deck.groupName, target.groupName), isNull(deck.deletedAt)))
          .all();

  const deckIds = targetDecks.map((row) => row.id);
  const joined =
    deckIds.length === 0
      ? []
      : ctx.db
          .select({ card, note })
          .from(card)
          .innerJoin(note, eq(card.noteId, note.id))
          .where(
            and(
              inArray(card.deckId, deckIds),
              eq(card.suspended, false),
              isNull(card.deletedAt),
              isNull(note.deletedAt),
              eq(note.status, 'active'),
              or(isNull(card.buriedUntil), lte(card.buriedUntil, ctx.now))
            )
          )
          .all();

  const notes = new Map(joined.map((row) => [row.note.id, toStudyNote(row.note)]));

  return buildQueue({
    cards: joined.map((row) => toStudyCard(row.card)).sort(compareCardIds),
    notes: [...notes.values()],
    decks: targetDecks.map(toStudyDeck),
    settings: studySettings,
    logsToday: logsToday.filter((log) => !undone.has(log.id)),
    now: ctx.now,
    seed: ctx.now,
    target
  });
}

/**
 * Today's queues for several deck/group targets in one batch (MCP `get_stats`
 * and `list_decks`, I 3·5절). Settings, today's logs, active decks and eligible
 * cards/notes are read once, then partitioned per deck and passed to
 * `core/queue.buildQueues`. Each result equals calling `getQueue` for that
 * target alone (same row order, settings, logs and limits).
 */
export function getQueues(ctx: StudyContext, targets: readonly QueueTarget[]): QueueResult[] {
  if (targets.length === 0) return [];

  const settingsRow = ctx.db.select().from(settings).get();
  if (!settingsRow) {
    throw new Error('settings row is missing');
  }

  const studySettings = toStudySettings(settingsRow);
  const start = dayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);
  const end = nextDayStart(ctx.now, studySettings.timezone, studySettings.dayStartHour);

  const logsToday = ctx.db
    .select({
      id: reviewLog.id,
      cardId: reviewLog.cardId,
      kind: reviewLog.kind,
      stateBefore: reviewLog.stateBefore
    })
    .from(reviewLog)
    .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
    .all();

  const undone = new Set(
    ctx.db
      .select({ id: reviewLog.id })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(and(gte(reviewLog.reviewTime, start), lt(reviewLog.reviewTime, end)))
      .all()
      .map((row) => row.id)
  );
  const validLogs = logsToday.filter((log) => !undone.has(log.id));

  const activeDecks = ctx.db.select().from(deck).where(isNull(deck.deletedAt)).all();
  const activeById = new Map(activeDecks.map((row) => [row.id, row]));
  const targetDecks = targets.map((target) => {
    if ('deckId' in target) {
      const row = activeById.get(target.deckId);
      return row ? [row] : [];
    }
    return activeDecks.filter((row) => row.groupName === target.groupName);
  });

  const deckIds = [...new Set(targetDecks.flat().map((row) => row.id))].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0
  );

  // Select only the columns queue construction uses. Reading full note rows
  // would parse the JSON `fields` of every active note just for daily counts.
  const placeholders = deckIds.map(() => '?').join(', ');
  const rows =
    deckIds.length === 0
      ? []
      : (rawClientOf(ctx.db)
          .prepare(
            `SELECT c.id AS card_id, c.note_id, c.deck_id AS card_deck_id, c.card_ord,
                    c.state, c.due_at, c.step, c.buried_until, n.deck_id AS note_deck_id
               FROM card c
               JOIN note n ON n.id = c.note_id
              WHERE c.deck_id IN (${placeholders})
                AND c.suspended = 0
                AND c.deleted_at IS NULL
                AND n.deleted_at IS NULL
                AND n.status = 'active'
                AND (c.buried_until IS NULL OR c.buried_until <= ?)`
          )
          .all(...deckIds, ctx.now) as QueueCardRow[]);

  const cardsByDeck = new Map<string, QueueCardInput[]>();
  const notesByDeck = new Map<string, Map<string, QueueNoteInput>>();
  for (const row of rows) {
    const studyCard: QueueCardInput = {
      id: row.card_id,
      noteId: row.note_id,
      deckId: row.card_deck_id,
      cardOrd: row.card_ord,
      state: row.state as CardStateValue,
      dueAt: row.due_at,
      step: row.step,
      suspended: false,
      buriedUntil: row.buried_until,
      deletedAt: null
    };
    const cardList = cardsByDeck.get(row.card_deck_id);
    if (cardList) cardList.push(studyCard);
    else cardsByDeck.set(row.card_deck_id, [studyCard]);

    let noteMap = notesByDeck.get(row.card_deck_id);
    if (!noteMap) {
      noteMap = new Map();
      notesByDeck.set(row.card_deck_id, noteMap);
    }
    if (!noteMap.has(row.note_id)) {
      noteMap.set(row.note_id, {
        id: row.note_id,
        deckId: row.note_deck_id,
        status: 'active',
        deletedAt: null
      });
    }
  }
  for (const deckCards of cardsByDeck.values()) deckCards.sort(compareCardIds);

  const batchTargets = targets.map((target, index) => {
    const decks = targetDecks[index]!;
    if (decks.length === 1) {
      const deckId = decks[0]!.id;
      return {
        cards: cardsByDeck.get(deckId) ?? [],
        notes: [...(notesByDeck.get(deckId)?.values() ?? [])],
        decks: decks.map(toStudyDeck),
        target
      };
    }

    const deckCardLists: QueueCardInput[][] = [];
    const notes = new Map<string, QueueNoteInput>();
    for (const deckRow of decks) {
      const deckCards = cardsByDeck.get(deckRow.id);
      if (deckCards) deckCardLists.push(deckCards);
      const deckNotes = notesByDeck.get(deckRow.id);
      if (deckNotes) {
        for (const [id, value] of deckNotes) {
          if (!notes.has(id)) notes.set(id, value);
        }
      }
    }
    return {
      cards: mergeSortedCards(deckCardLists),
      notes: [...notes.values()],
      decks: decks.map(toStudyDeck),
      target
    };
  });

  return buildQueues({
    settings: studySettings,
    logsToday: validLogs,
    now: ctx.now,
    seed: ctx.now,
    targets: batchTargets
  });
}
