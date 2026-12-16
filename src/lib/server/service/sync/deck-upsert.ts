/** Sync `upsert deck` handler (F 5절, B 3·4절). */
import { and, eq, isNull } from 'drizzle-orm';
import { normalizeGroupName } from '../../../core/text/normalize.js';
import { nextServerSeq } from '../../db/seq.js';
import { deck } from '../../db/schema.js';
import type { DeckPayload } from '../../../shared/schema/sync.js';
import { cascadeDeleteDeck, type SyncExecutor } from './cascade.js';
import { cascadeAndStampDeck, insertAudit, lwwOf } from './entity-shared.js';
import type { OpResult, SyncContext } from './types.js';
import { deckNameKey, incomingWins } from './util.js';

/**
 * Appends ` (2)`, ` (3)`… when another active deck in the same group already
 * uses the name (case-insensitive, B 3절).
 */
export function resolveAvailableDeckName(
  groupName: string | null,
  requestedName: string,
  takenKeys: ReadonlySet<string>
): { name: string; renamed: boolean } {
  if (!takenKeys.has(deckNameKey(groupName, requestedName))) {
    return { name: requestedName, renamed: false };
  }
  let suffix = 2;
  while (takenKeys.has(deckNameKey(groupName, `${requestedName} (${suffix})`))) {
    suffix += 1;
  }
  return { name: `${requestedName} (${suffix})`, renamed: true };
}

type ExistingDeck = typeof deck.$inferSelect;

function findDeckNameConflict(
  tx: SyncExecutor,
  groupName: string | null,
  requestedName: string,
  deckId: string
): { name: string; renamed: boolean } {
  const family = tx
    .select()
    .from(deck)
    .where(
      groupName === null
        ? and(isNull(deck.groupName), isNull(deck.deletedAt))
        : and(eq(deck.groupName, groupName), isNull(deck.deletedAt))
    )
    .all();
  const taken = new Set(
    family.filter((row) => row.id !== deckId).map((row) => deckNameKey(row.groupName, row.name))
  );
  return resolveAvailableDeckName(groupName, requestedName, taken);
}

function writeDeckRow(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: DeckPayload,
  existing: ExistingDeck | undefined,
  values: {
    groupName: string | null;
    name: string;
    deletedAt: number | null;
  }
): void {
  const rowValues = {
    groupName: values.groupName,
    name: values.name,
    description: payload.description,
    createdAt: payload.created_at,
    updatedAt: payload.updated_at,
    deletedAt: values.deletedAt,
    deviceId: ctx.deviceId,
    serverSeq: nextServerSeq(tx)
  };

  if (existing) {
    tx.update(deck)
      .set({ ...rowValues, createdAt: existing.createdAt })
      .where(eq(deck.id, payload.id))
      .run();
  } else {
    tx.insert(deck)
      .values({ id: payload.id, ...rowValues })
      .run();
  }
}

export function handleDeckUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: DeckPayload
): OpResult {
  const existing = tx.select().from(deck).where(eq(deck.id, payload.id)).get();
  if (existing && existing.deletedAt !== null) {
    return { status: 'applied' };
  }
  const incoming = { updatedAt: payload.updated_at, deviceId: ctx.deviceId };
  if (existing && !incomingWins(incoming, lwwOf(existing))) {
    return { status: 'applied' };
  }

  const groupName = normalizeGroupName(payload.group_name);
  let name = payload.name.trim();
  if (name === '') {
    return { status: 'rejected', reason: 'invalid_input' };
  }
  let renamed = false;
  const deletedAt = payload.deleted_at ?? null;

  if (existing && deletedAt !== null) {
    cascadeAndStampDeck(tx, ctx, payload.id, deletedAt);
    return { status: 'applied' };
  }

  if (deletedAt === null) {
    const resolved = findDeckNameConflict(tx, groupName, name, payload.id);
    name = resolved.name;
    renamed = resolved.renamed;
  }

  writeDeckRow(tx, ctx, payload, existing, { groupName, name, deletedAt });

  if (deletedAt !== null) {
    cascadeDeleteDeck(tx, payload.id, { now: ctx.now, deviceId: ctx.deviceId, deletedAt });
    return { status: 'applied' };
  }

  if (renamed) {
    insertAudit(tx, ctx, 'sync', 'deck_name_conflict', [payload.id], `renamed to ${name}`);
    return { status: 'conflict_resolved', renamed_to: name };
  }

  return { status: 'applied' };
}
