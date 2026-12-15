/**
 * MCP stats (E 3절 `get_stats`, C 10절, I 5절 study).
 *
 * Today's summary and retention follow the same rules as the home screen:
 * undone reviews are excluded, retention counts `state_before = Review`
 * reviews in the last 30 days with `rating != 1`. Deck/group counts use the
 * same `core/queue` as the study screen.
 */
import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { dayStart, nextDayStart } from '../../../core/time/day.js';
import { card, deck, note, reviewLog, reviewUndo, settings } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import { record as recordAudit } from '../audit/index.js';
import type { ServiceContext } from '../context.js';
import { getQueue } from './queue.js';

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

function countsFor(
  ctx: ServiceContext,
  target: { deckId: string } | { groupName: string }
): StatCounts {
  const queue = getQueue(
    { db: ctx.db, now: ctx.now, deviceId: ctx.deviceId ?? '', deviceSeq: 0 },
    target
  );
  return {
    new: queue.counts.new,
    learning: queue.counts.learningToday + queue.counts.dayLearning,
    review: queue.counts.reviews
  };
}

export function getStats(ctx: ServiceContext): StudyStats {
  const settingsRow = ctx.db.select().from(settings).where(eq(settings.id, 'singleton')).get();
  if (!settingsRow) throw new Error('settings row is missing');

  const todayStart = dayStart(ctx.now, settingsRow.timezone, settingsRow.dayStartHour);
  const todayEnd = nextDayStart(ctx.now, settingsRow.timezone, settingsRow.dayStartHour);
  const retentionStart = todayStart - 30 * 86_400_000;

  const logs = ctx.db
    .select()
    .from(reviewLog)
    .where(and(gte(reviewLog.reviewTime, retentionStart), lt(reviewLog.reviewTime, todayEnd)))
    .all();
  const undone = new Set(
    ctx.db
      .select({ id: reviewLog.id })
      .from(reviewUndo)
      .innerJoin(reviewLog, eq(reviewUndo.reviewId, reviewLog.id))
      .where(and(gte(reviewLog.reviewTime, retentionStart), lt(reviewLog.reviewTime, todayEnd)))
      .all()
      .map((row) => row.id)
  );

  const validLogs = logs.filter((log) => !undone.has(log.id));
  const todayLogs = validLogs.filter(
    (log) => log.reviewTime >= todayStart && log.reviewTime < todayEnd
  );
  const todayReviews = todayLogs.filter((log) => log.kind === 'review');
  const retentionLogs = validLogs.filter((log) => log.kind === 'review' && log.stateBefore === 2);
  const retention =
    retentionLogs.length === 0
      ? null
      : retentionLogs.filter((log) => log.rating !== 1).length / retentionLogs.length;

  const activeDecks = ctx.db
    .select()
    .from(deck)
    .where(isNull(deck.deletedAt))
    .orderBy(deck.id)
    .all();
  const decks = activeDecks.map((row) => ({
    id: row.id,
    group_name: row.groupName,
    name: row.name,
    counts: countsFor(ctx, { deckId: row.id })
  }));

  const groupNames = [
    ...new Set(
      activeDecks
        .map((row) => row.groupName)
        .filter((name): name is string => typeof name === 'string' && name.length > 0)
    )
  ].sort();
  const groups = groupNames.map((name) => ({
    name,
    counts: countsFor(ctx, { groupName: name })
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
      reviewed: todayReviews.length,
      study_ms: todayLogs.reduce((total, log) => total + log.durationMs, 0)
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
