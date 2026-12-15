/**
 * Append-only activity log (B `audit_log`, E 5절, I 5절).
 *
 * Only the actions listed in E 5절 are recorded. Summaries carry target ids,
 * counts and action names only — never note/card content or raw tokens.
 */
import { and, desc, eq, gte, lte, or, lt, type SQL } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import type { AuditListQuery } from '../../../shared/schema/audit.js';
import type { DbExecutor } from '../../db/client.js';
import { auditLog } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';

export type AuditActor = 'ui' | 'mcp' | 'sync';

export type AuditAction =
  | 'mcp_add_notes'
  | 'mcp_update_note'
  | 'mcp_create_deck'
  | 'mcp_delete_notes'
  | 'mcp_suspend_cards'
  | 'token_issue'
  | 'token_revoke'
  | 'note_delete_confirmed'
  | 'device_revoke'
  | 'deck_name_conflict';

export interface AuditRecordContext {
  now: number;
  actor: AuditActor;
  tokenId?: string | null;
}

export interface AuditItem {
  id: string;
  created_at: number;
  actor: string;
  token_id: string | null;
  action: string;
  target_ids: string[];
  summary: string;
}

export interface AuditListResult {
  items: AuditItem[];
  next_cursor: string | null;
}

/** Records one audit row on the caller's transaction/executor. */
export function record(
  tx: DbExecutor,
  ctx: AuditRecordContext,
  action: AuditAction,
  targetIds: readonly string[],
  summary: string
): void {
  tx.insert(auditLog)
    .values({
      id: uuidv7(ctx.now),
      createdAt: ctx.now,
      actor: ctx.actor,
      tokenId: ctx.tokenId ?? null,
      action,
      targetIds: [...targetIds],
      summary
    })
    .run();
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  const separator = cursor.indexOf(':');
  if (separator <= 0) {
    throw new DomainError('invalid_input', 'Invalid audit cursor', { reason: 'invalid_cursor' });
  }
  const createdAt = Number(cursor.slice(0, separator));
  const id = cursor.slice(separator + 1);
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || id.length === 0) {
    throw new DomainError('invalid_input', 'Invalid audit cursor', { reason: 'invalid_cursor' });
  }
  return { createdAt, id };
}

function toItem(row: typeof auditLog.$inferSelect): AuditItem {
  return {
    id: row.id,
    created_at: row.createdAt,
    actor: row.actor,
    token_id: row.tokenId,
    action: row.action,
    target_ids: row.targetIds,
    summary: row.summary
  };
}

export function list(ctx: ServiceContext, query: AuditListQuery): AuditListResult {
  if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
    throw new DomainError('invalid_input', 'Audit range is invalid', { reason: 'invalid_range' });
  }

  const conditions: SQL[] = [];
  if (query.actor !== undefined) conditions.push(eq(auditLog.actor, query.actor));
  if (query.action !== undefined) conditions.push(eq(auditLog.action, query.action));
  if (query.token_id !== undefined) conditions.push(eq(auditLog.tokenId, query.token_id));
  if (query.from !== undefined) conditions.push(gte(auditLog.createdAt, query.from));
  if (query.to !== undefined) conditions.push(lte(auditLog.createdAt, query.to));

  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor);
    const cursorCondition = or(
      lt(auditLog.createdAt, cursor.createdAt),
      and(eq(auditLog.createdAt, cursor.createdAt), lt(auditLog.id, cursor.id))
    );
    if (cursorCondition) conditions.push(cursorCondition);
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const rows = ctx.db
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(query.limit + 1)
    .all();

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const last = page.at(-1);
  return {
    items: page.map(toItem),
    next_cursor: hasMore && last ? `${last.createdAt}:${last.id}` : null
  };
}
