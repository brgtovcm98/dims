/**
 * MCP stats (E 3절 `get_stats`, C 10절, I 5절 study).
 *
 * Today's summary and retention follow the same rules as the home screen:
 * undone reviews are excluded, retention counts `state_before = Review`
 * reviews in the last 30 days with `rating != 1`. Deck/group counts use the
 * same `core/queue` as the study screen.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { dayStart, nextDayStart } from '../../../core/time/day.js';
import { card, deck, note, settings } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import { record as recordAudit } from '../audit/index.js';
import type { ServiceContext } from '../context.js';
import { getQueues } from './queue.js';

export interface StatCounts {
  new: number;
  learning: number;
  review: number;
}

export interface StudyStats {
  today: { reviewed: number; study_ms: number };
  retention_30d: number | null;
  decks: Array<{ id: string; group_name: string | null; name: string; counts: StatCounts }>;
  groups: Array<{ name: string; counts: StatCounts }>;
  leeches: Array<{ note_id: string; deck_id: string; notetype: string; sort_text: string }>;
}

function toStatCounts(queue: {
  counts: { new: number; learningToday: number; dayLearning: number; reviews: number };
}): StatCounts {
  return {
    new: queue.counts.new,
    learning: queue.counts.learningToday + queue.counts.dayLearning,
    review: queue.counts.reviews
  };
}

interface RawConnection {
  prepare(sql: string): { get(...params: unknown[]): unknown };
}

interface LogSummaryRow {
  reviewed: number;
  study_ms: number;
  retention_total: number;
  retention_good: number;
}

function rawClientOf(db: ServiceContext['db']): RawConnection {
  const client = (db as unknown as { $client?: RawConnection }).$client;
  if (!client) throw new Error('database client is not available');
  return client;
}

export function getStats(ctx: ServiceContext): StudyStats {
  const settingsRow = ctx.db.select().from(settings).where(eq(settings.id, 'singleton')).get();
  if (!settingsRow) throw new Error('settings row is missing');

  const todayStart = dayStart(ctx.now, settingsRow.timezone, settingsRow.dayStartHour);
  const todayEnd = nextDayStart(ctx.now, settingsRow.timezone, settingsRow.dayStartHour);
  const retentionStart = todayStart - 30 * 86_400_000;

  // Aggregate in SQL so 30 days of review logs are not parsed/loaded into JS.
  // Undone reviews are excluded by the same join rule as C 8절.
  const summary = rawClientOf(ctx.db)
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN r.review_time >= ? AND r.kind = 'review' THEN 1 ELSE 0 END), 0)
           AS reviewed,
         COALESCE(SUM(CASE WHEN r.review_time >= ? THEN r.duration_ms ELSE 0 END), 0)
           AS study_ms,
         COALESCE(
           SUM(CASE WHEN r.kind = 'review' AND r.state_before = 2 THEN 1 ELSE 0 END), 0
         ) AS retention_total,
         COALESCE(
           SUM(
             CASE WHEN r.kind = 'review' AND r.state_before = 2 AND r.rating != 1
               THEN 1 ELSE 0 END
           ),
           0
         ) AS retention_good
       FROM review_log r
       WHERE r.review_time >= ? AND r.review_time < ?
         AND NOT EXISTS (SELECT 1 FROM review_undo u WHERE u.review_id = r.id)`
    )
    .get(todayStart, todayStart, retentionStart, todayEnd) as LogSummaryRow;
  const retention =
    summary.retention_total === 0 ? null : summary.retention_good / summary.retention_total;

  const activeDecks = ctx.db
    .select()
    .from(deck)
    .where(isNull(deck.deletedAt))
    .orderBy(deck.id)
    .all();
  const groupNames = [
    ...new Set(
      activeDecks
        .map((row) => row.groupName)
        .filter((name): name is string => typeof name === 'string' && name.length > 0)
    )
  ].sort();
  const queues = getQueues(
    { db: ctx.db, now: ctx.now, deviceId: ctx.deviceId ?? '', deviceSeq: 0 },
    [
      ...activeDecks.map((row) => ({ deckId: row.id })),
      ...groupNames.map((name) => ({ groupName: name }))
    ]
  );
  const decks = activeDecks.map((row, index) => ({
    id: row.id,
    group_name: row.groupName,
    name: row.name,
    counts: toStatCounts(queues[index]!)
  }));
  const groups = groupNames.map((name, index) => ({
    name,
    counts: toStatCounts(queues[activeDecks.length + index]!)
  }));

  const leeches = ctx.db
    .select({
      id: note.id,
      deckId: note.deckId,
      notetype: note.notetype,
      sortText: note.sortText
    })
    .from(note)
    .where(
      and(
        isNull(note.deletedAt),
        sql`(EXISTS (SELECT 1 FROM note_tag WHERE note_tag.note_id = ${note.id} AND note_tag.tag = 'leech' AND note_tag.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM card WHERE card.note_id = ${note.id} AND card.deleted_at IS NULL AND card.lapses >= ${settingsRow.leechThreshold}))`
      )
    )
    .orderBy(note.id)
    .all()
    .map((row) => ({
      note_id: row.id,
      deck_id: row.deckId,
      notetype: row.notetype,
      sort_text: row.sortText
    }));

  return {
    today: {
      reviewed: summary.reviewed,
      study_ms: summary.study_ms
    },
    retention_30d: retention,
    decks,
    groups,
    leeches
  };
}

export function setCardsSuspended(
  ctx: ServiceContext,
  input: { cardIds: readonly string[]; suspended: boolean }
): { updated: string[]; unchanged: string[]; missing: string[] } {
  const updated: string[] = [];
  const unchanged: string[] = [];
  const missing: string[] = [];

  ctx.db.transaction((tx) => {
    for (const cardId of new Set(input.cardIds)) {
      const row = tx.select().from(card).where(eq(card.id, cardId)).get();
      if (!row || row.deletedAt !== null) {
        missing.push(cardId);
        continue;
      }
      if (row.suspended === input.suspended) {
        unchanged.push(cardId);
        continue;
      }
      tx.update(card)
        .set({
          suspended: input.suspended,
          updatedAt: ctx.now,
          deviceId: ctx.deviceId ?? row.deviceId,
          serverSeq: nextServerSeq(tx)
        })
        .where(eq(card.id, cardId))
        .run();
      updated.push(cardId);
    }

    if (ctx.actor === 'mcp' && updated.length > 0) {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
        'mcp_suspend_cards',
        updated,
        input.suspended
          ? `suspended ${updated.length} cards`
          : `unsuspended ${updated.length} cards`
      );
    }
  });

  return { updated, unchanged, missing };
}
