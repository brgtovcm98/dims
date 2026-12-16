/** Shared note field, version, card-row and search-index helpers. */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { ComputedCard } from '../../../core/cardgen/index.js';
import { hasFieldValue, plainText } from '../../../core/cardgen/index.js';
import { isBuiltinNoteTypeId } from '../../../core/notetype/builtins.js';
import { normalizeTag } from '../../../core/text/normalize.js';
import { NOTE_SOURCES, NOTE_STATUSES, type NoteTypeDefinition } from '../../../shared/types.js';
import type { DbExecutor } from '../../db/client.js';
import { deck, noteTypeVersion } from '../../db/schema.js';
import { DomainError } from '../errors.js';
import type { ServiceContext } from '../context.js';

export interface RawExecutor {
  run(query: SQL): unknown;
}

type VersionRow = typeof noteTypeVersion.$inferSelect;

export interface ResolvedVersion {
  row: VersionRow;
  definition: NoteTypeDefinition;
}

export const NOTE_STATUS_SET: ReadonlySet<string> = new Set(NOTE_STATUSES);
export const NOTE_SOURCE_SET: ReadonlySet<string> = new Set(NOTE_SOURCES);

export function resolveVersion(
  db: DbExecutor,
  notetype: string,
  versionId: string | undefined
): ResolvedVersion | null {
  const requested =
    versionId !== undefined && versionId.trim().length > 0
      ? versionId.trim()
      : isBuiltinNoteTypeId(notetype)
        ? `${notetype}@1`
        : '';

  if (requested.length === 0) {
    return null;
  }

  const row = db
    .select()
    .from(noteTypeVersion)
    .where(and(eq(noteTypeVersion.typeId, notetype), eq(noteTypeVersion.id, requested)))
    .get();

  return row ? { row, definition: row.definition } : null;
}

export function requireActiveDeck(db: DbExecutor, deckId: string): void {
  const row = db.select({ deletedAt: deck.deletedAt }).from(deck).where(eq(deck.id, deckId)).get();
  if (!row || row.deletedAt !== null) {
    throw new DomainError('invalid_input', `unknown or deleted deck "${deckId}"`, {
      reason: 'unknown_deck',
      deckId
    });
  }
}

export function checkFieldValues(
  definition: NoteTypeDefinition,
  fields: Record<string, string>
): { unknownFields: string[]; nonStringFields: string[]; missingRequired: string[] } {
  const known = new Set(definition.fields.map((field) => field.id));
  const unknownFields = Object.keys(fields).filter((key) => !known.has(key));
  const nonStringFields = Object.entries(fields)
    .filter(([, value]) => typeof value !== 'string')
    .map(([key]) => key);
  const missingRequired = definition.fields
    .filter((field) => field.required && !hasFieldValue(fields[field.id]))
    .map((field) => field.id);

  return { unknownFields, nonStringFields, missingRequired };
}

export function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!tags) return [];
  const unique = new Set<string>();
  for (const tag of tags) {
    const normalized = normalizeTag(tag);
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return [...unique];
}

function noteFtsBody(fields: Record<string, string>): string {
  return Object.values(fields)
    .map((value) => plainText(value))
    .filter((value) => value.length > 0)
    .join('\n');
}

export function insertNoteFts(
  tx: DbExecutor & RawExecutor,
  noteId: string,
  fields: Record<string, string>
): void {
  tx.run(sql`INSERT INTO note_fts (note_id, body) VALUES (${noteId}, ${noteFtsBody(fields)})`);
}

export function replaceNoteFts(
  tx: DbExecutor & RawExecutor,
  noteId: string,
  fields: Record<string, string>
): void {
  tx.run(sql`DELETE FROM note_fts WHERE note_id = ${noteId}`);
  insertNoteFts(tx, noteId, fields);
}

export function cardInsertValues(
  ctx: ServiceContext,
  serverSeq: number,
  noteId: string,
  deckId: string,
  computed: ComputedCard
) {
  return {
    id: computed.id,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    deletedAt: null,
    deviceId: ctx.deviceId ?? null,
    serverSeq,
    noteId,
    templateId: computed.templateId,
    cardOrd: computed.cardOrd,
    deckId,
    state: 0,
    dueAt: ctx.now,
    stability: null,
    stabilityFast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    lastReviewAt: null,
    suspended: false,
    buriedUntil: null,
    modelVersion: 'FSRS-7'
  };
}
