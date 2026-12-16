/**
 * Deck writes and same-group name conflict resolution (I 5절 decks, F 5절).
 *
 * `create` is the MCP/import path: a duplicate name is an error, because the
 * caller is online. Sync push uses `resolveDeckNameConflict` and stores the
 * returned ` (2)`, ` (3)`… name with `conflict_resolved`.
 */
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { normalizeGroupName } from '../../../core/text/normalize.js';
import type { DbExecutor } from '../../db/client.js';
import { deck } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { record as recordAudit } from '../audit/index.js';
import { getQueues } from '../study/queue.js';

export interface CreateDeckInput {
  id?: string;
  groupName?: string | null;
  name: string;
  description?: string;
  createdAt?: number;
  updatedAt?: number;
  deviceId?: string | null;
}

export interface DeckResult {
  id: string;
  groupName: string | null;
  name: string;
  description: string;
}

function activeNameMatch(
  db: DbExecutor,
  groupName: string | null,
  name: string,
  excludeId?: string
) {
  const conditions = [
    isNull(deck.deletedAt),
    eq(sql`coalesce(${deck.groupName}, '')`, groupName ?? ''),
    eq(sql`lower(${deck.name})`, name.toLowerCase())
  ];
  if (excludeId !== undefined) {
    conditions.push(sql`${deck.id} <> ${excludeId}`);
  }
  return db
    .select({ id: deck.id })
    .from(deck)
    .where(and(...conditions))
    .get();
}

/** Case-insensitive, same-group, active-only duplicate check (B `deck`). */
export function deckNameExists(
  db: DbExecutor,
  groupName: string | null,
  name: string,
  excludeId?: string
): boolean {
  return activeNameMatch(db, normalizeGroupName(groupName), name.trim(), excludeId) !== undefined;
}

/**
 * Returns a free name in the same group: `name`, then `name (2)`, `name (3)`…
 * Soft-deleted decks do not participate because the unique index excludes them.
 */
export function resolveDeckNameConflict(
  db: DbExecutor,
  groupName: string | null,
  name: string,
  excludeId?: string
): string {
  const normalizedGroup = normalizeGroupName(groupName);
  const base = name.trim();

  if (!deckNameExists(db, normalizedGroup, base, excludeId)) {
    return base;
  }

  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${base} (${suffix})`;
    if (!deckNameExists(db, normalizedGroup, candidate, excludeId)) {
      return candidate;
    }
  }

  throw new DomainError('conflict', `could not resolve deck name "${base}"`, {
    reason: 'deck_name_exhausted'
  });
}

/** Creates a deck; a duplicate name in the group is an error for online callers. */
export function create(ctx: ServiceContext, input: CreateDeckInput): DeckResult {
  const groupName = normalizeGroupName(input.groupName);
  const name = (input.name ?? '').trim();
  if (name.length === 0) {
    throw new DomainError('invalid_input', 'deck name is required', {
      reason: 'missing_deck_name'
    });
  }
  if (deckNameExists(ctx.db, groupName, name)) {
    throw new DomainError('conflict', `a deck named "${name}" already exists in this group`, {
      reason: 'deck_name_conflict',
      groupName,
      name
    });
  }

  const id = (input.id ?? '').trim() || uuidv7(ctx.now);
  const description = input.description ?? '';

  const sameId = ctx.db.select({ id: deck.id }).from(deck).where(eq(deck.id, id)).get();
  if (sameId) {
    throw new DomainError('conflict', `deck "${id}" already exists`, {
      reason: 'deck_id_conflict',
      deckId: id
    });
  }

  ctx.db.transaction((tx) => {
    tx.insert(deck)
      .values({
        id,
        createdAt: input.createdAt ?? ctx.now,
        updatedAt: input.updatedAt ?? ctx.now,
        deletedAt: null,
        deviceId: input.deviceId ?? ctx.deviceId ?? null,
        serverSeq: nextServerSeq(tx),
        groupName,
        name,
        description
      })
      .run();
    if (ctx.actor === 'mcp') {
      recordAudit(
        tx,
        { now: ctx.now, actor: 'mcp', tokenId: ctx.tokenId ?? null },
        'mcp_create_deck',
        [id],
        'deck created'
      );
    }
  });

  return { id, groupName, name, description };
}

export interface DeckCounts {
  new: number;
  learning: number;
  review: number;
}

export interface DeckWithCounts extends DeckResult {
  counts: DeckCounts;
}

export interface GroupWithCounts {
  name: string;
  counts: DeckCounts;
}

export interface DecksListResult {
  decks: DeckWithCounts[];
  groups: GroupWithCounts[];
  next_cursor: string | null;
}

function toDeckCounts(queue: {
  counts: { new: number; learningToday: number; dayLearning: number; reviews: number };
}): DeckCounts {
  return {
    new: queue.counts.new,
    learning: queue.counts.learningToday + queue.counts.dayLearning,
    review: queue.counts.reviews
  };
}

export function listWithCounts(
  ctx: ServiceContext,
  query: { limit: number; cursor?: string }
): DecksListResult {
  const conditions = [isNull(deck.deletedAt)];
  if (query.cursor !== undefined) conditions.push(gt(deck.id, query.cursor));
  const rows = ctx.db
    .select()
    .from(deck)
    .where(and(...conditions))
    .orderBy(deck.id)
    .limit(query.limit + 1)
    .all();
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;

  const groupRows = ctx.db
    .select({ groupName: deck.groupName })
    .from(deck)
    .where(isNull(deck.deletedAt))
    .all();
  const groupNames = [
    ...new Set(
      groupRows
        .map((row) => row.groupName)
        .filter((name): name is string => typeof name === 'string' && name.length > 0)
    )
  ].sort();
  const queues = getQueues(
    { db: ctx.db, now: ctx.now, deviceId: ctx.deviceId ?? '', deviceSeq: 0 },
    [...page.map((row) => ({ deckId: row.id })), ...groupNames.map((name) => ({ groupName: name }))]
  );
  const decks = page.map((row, index) => ({
    id: row.id,
    groupName: row.groupName,
    name: row.name,
    description: row.description,
    counts: toDeckCounts(queues[index]!)
  }));
  const groups = groupNames.map((name, index) => ({
    name,
    counts: toDeckCounts(queues[page.length + index]!)
  }));

  return {
    decks,
    groups,
    next_cursor: hasMore && decks.length > 0 ? decks[decks.length - 1].id : null
  };
}
