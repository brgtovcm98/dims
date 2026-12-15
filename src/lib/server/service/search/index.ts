/**
 * Server-side note search for MCP `search_notes` (E 2절, I 5절 search).
 *
 * Free text uses the SQLite FTS5 `note_fts` table with `LIKE` (trigram index
 * for 3+ characters, full scan below that). Structured filters use ordinary
 * joins/EXISTS predicates. Results are ordered by note id and paginated by the
 * last returned id.
 */
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { normalizeTag } from '../../../core/text/normalize.js';
import type { SearchNotesInput } from '../../../shared/schema/mcp.js';
import { deck, note, noteTag, settings } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';

export interface NoteSummary {
  id: string;
  deck_id: string;
  group_name: string | null;
  notetype: string;
  version_id: string;
  fields: Record<string, string>;
  sort_text: string;
  status: string;
  source: string;
  tags: string[];
  created_at: number;
  updated_at: number;
}

export interface SearchNotesResult {
  notes: NoteSummary[];
  next_cursor: string | null;
}

const CARD_STATES: Record<string, number> = {
  new: 0,
  learning: 1,
  review: 2,
  relearning: 3
};

function textCondition(query: string): SQL {
  const usesEscape = /[%_]/.test(query);
  const escaped = usesEscape ? query.replace(/[\\%_]/g, '\\$&') : query;
  const pattern = `%${escaped}%`;
  if (usesEscape) {
    return sql`${note.id} IN (SELECT note_id FROM note_fts WHERE body LIKE ${pattern} ESCAPE '\\')`;
  }
  return sql`${note.id} IN (SELECT note_id FROM note_fts WHERE body LIKE ${pattern})`;
}

export function searchNotes(ctx: ServiceContext, query: SearchNotesInput): SearchNotesResult {
  const conditions: SQL[] = [isNull(note.deletedAt)];
  if (query.cursor !== undefined) {
    conditions.push(sql`${note.id} > ${query.cursor}`);
  }

  const text = query.query?.trim() ?? '';
  if (text.length > 0) {
    conditions.push(textCondition(text));
  }
  if (query.deck_id !== undefined) {
    conditions.push(eq(note.deckId, query.deck_id));
  }
  if (query.group_name !== undefined) {
    conditions.push(eq(deck.groupName, query.group_name));
    conditions.push(isNull(deck.deletedAt));
  }
  if (query.notetype !== undefined) {
    conditions.push(eq(note.notetype, query.notetype));
  }
  if (query.status !== undefined) {
    conditions.push(eq(note.status, query.status));
  }
  if (query.tag !== undefined) {
    const tag = normalizeTag(query.tag);
    conditions.push(
      sql`EXISTS (SELECT 1 FROM note_tag WHERE note_tag.note_id = ${note.id} AND note_tag.tag = ${tag} AND note_tag.deleted_at IS NULL)`
    );
  }
  if (query.state !== undefined) {
    const state = CARD_STATES[query.state];
    conditions.push(
      sql`EXISTS (SELECT 1 FROM card WHERE card.note_id = ${note.id} AND card.deleted_at IS NULL AND card.state = ${state})`
    );
  }
  if (query.suspended !== undefined) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM card WHERE card.note_id = ${note.id} AND card.deleted_at IS NULL AND card.suspended = ${query.suspended ? 1 : 0})`
    );
  }
  if (query.leech !== undefined) {
    const settingsRow = ctx.db.select().from(settings).where(eq(settings.id, 'singleton')).get();
    const threshold = settingsRow?.leechThreshold ?? 8;
    const leechCondition = sql`(EXISTS (SELECT 1 FROM note_tag WHERE note_tag.note_id = ${note.id} AND note_tag.tag = 'leech' AND note_tag.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM card WHERE card.note_id = ${note.id} AND card.deleted_at IS NULL AND card.lapses >= ${threshold}))`;
    conditions.push(query.leech ? leechCondition : sql`NOT (${leechCondition})`);
  }

  const rows = ctx.db
    .select({ note, groupName: deck.groupName })
    .from(note)
    .leftJoin(deck, eq(note.deckId, deck.id))
    .where(and(...conditions))
    .orderBy(note.id)
    .limit(query.limit + 1)
    .all();

  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const ids = page.map((row) => row.note.id);
  const tagsByNote = new Map<string, string[]>();
  if (ids.length > 0) {
    const tagRows = ctx.db
      .select({ noteId: noteTag.noteId, tag: noteTag.tag })
      .from(noteTag)
      .where(and(inArray(noteTag.noteId, ids), isNull(noteTag.deletedAt)))
      .all();
    for (const row of tagRows) {
      const list = tagsByNote.get(row.noteId) ?? [];
      list.push(row.tag);
      tagsByNote.set(row.noteId, list);
    }
  }

  const notes = page.map(({ note: row, groupName }): NoteSummary => ({
    id: row.id,
    deck_id: row.deckId,
    group_name: groupName ?? null,
    notetype: row.notetype,
    version_id: row.versionId,
    fields: row.fields,
    sort_text: row.sortText,
    status: row.status,
    source: row.source,
    tags: (tagsByNote.get(row.id) ?? []).sort(),
    created_at: row.createdAt,
    updated_at: row.updatedAt
  }));

  const last = notes.at(-1);
  return {
    notes,
    next_cursor: hasMore && last ? last.id : null
  };
}
