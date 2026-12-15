/**
 * Note type queries (I 5절 notetypes, F 5절 "사용자 정의 유형의 동기화").
 *
 * Sync `note_type` upserts are handled by `service/sync/entity-ops.ts`
 * (`handleNoteTypeUpsert`); this module keeps only the shared `stableJson`
 * helper and the MCP read queries.
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { noteType, noteTypeVersion } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';

/** Deterministic JSON for immutable-content comparisons. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export interface NoteTypeSummary {
  id: string;
  name: string;
  current_version_id: string | null;
  archived_at: number | null;
}

export interface NoteTypeListResult {
  note_types: NoteTypeSummary[];
  next_cursor: string | null;
}

export function list(
  ctx: ServiceContext,
  query: { limit: number; cursor?: string }
): NoteTypeListResult {
  const conditions = [isNull(noteType.deletedAt), isNull(noteType.archivedAt)];
  if (query.cursor !== undefined) conditions.push(gt(noteType.id, query.cursor));
  const rows = ctx.db
    .select()
    .from(noteType)
    .where(and(...conditions))
    .orderBy(noteType.id)
    .limit(query.limit + 1)
    .all();
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const noteTypes = page.map((row) => ({
    id: row.id,
    name: row.name,
    current_version_id: row.currentVersionId,
    archived_at: row.archivedAt
  }));
  return {
    note_types: noteTypes,
    next_cursor: hasMore && noteTypes.length > 0 ? noteTypes[noteTypes.length - 1].id : null
  };
}

export interface NoteTypeDetail {
  id: string;
  name: string;
  current_version_id: string | null;
  version_id: string;
  definition: NoteTypeDefinition;
}

export function get(ctx: ServiceContext, id: string, versionId?: string): NoteTypeDetail {
  const typeRow = ctx.db.select().from(noteType).where(eq(noteType.id, id)).get();
  if (!typeRow || typeRow.deletedAt !== null) {
    throw new DomainError('not_found', `note type "${id}" does not exist`);
  }
  const selectedVersionId = versionId ?? typeRow.currentVersionId;
  if (!selectedVersionId) {
    throw new DomainError('not_found', `note type "${id}" has no current version`);
  }
  const versionRow = ctx.db
    .select()
    .from(noteTypeVersion)
    .where(and(eq(noteTypeVersion.typeId, id), eq(noteTypeVersion.id, selectedVersionId)))
    .get();
  if (!versionRow) {
    throw new DomainError('not_found', `note type version "${selectedVersionId}" does not exist`);
  }
  return {
    id: typeRow.id,
    name: typeRow.name,
    current_version_id: typeRow.currentVersionId,
    version_id: versionRow.id,
    definition: versionRow.definition
  };
}
