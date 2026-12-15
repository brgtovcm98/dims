/** P05 note editor helpers (H P05, D 1~4절). Pure transformations and checks. */
import { scanCloze } from '../../core/text/cloze.js';
import { isBuiltinNoteTypeId } from '../../core/notetype/builtins.js';
import { normalizeTag } from '../../core/text/normalize.js';
import { hasFieldValue } from '../../core/text/plain.js';
import type { FieldKind, NoteTypeDefinition } from '../../shared/types.js';

export type { FieldKind };

export function definitionOf(value: unknown): NoteTypeDefinition | null {
  if (value === null || typeof value !== 'object') return null;
  const definition = value as NoteTypeDefinition;
  if (!Array.isArray(definition.fields) || !Array.isArray(definition.templates)) return null;
  return definition;
}

export function fieldKind(definition: NoteTypeDefinition, fieldId: string): FieldKind {
  return definition.fields.find((field) => field.id === fieldId)?.kind ?? 'markdown';
}

export function emptyFields(definition: NoteTypeDefinition): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const field of definition.fields) fields[field.id] = '';
  return fields;
}

/** Drops values for fields the version does not define and coerces to strings. */
export function normalizeFieldValues(
  definition: NoteTypeDefinition,
  values: Record<string, string> | null | undefined
): Record<string, string> {
  const fields = emptyFields(definition);
  for (const field of definition.fields) {
    const value = values?.[field.id];
    if (typeof value === 'string') fields[field.id] = value;
  }
  return fields;
}

/**
 * B 4절: built-in save gates follow the per-direction generation rules, not
 * the definition's `required` flags (those gate custom types only). For
 * `reversed` each face only gates its own direction, so no field is
 * globally required — a note with a single filled face still saves one card.
 */
export function builtinRequiredFieldIds(typeId: string): readonly string[] {
  switch (typeId) {
    case 'basic':
      return ['front'];
    case 'type':
      return ['front', 'answer'];
    case 'cloze':
      return ['text'];
    default:
      return [];
  }
}

export function missingRequiredFields(
  typeId: string,
  definition: NoteTypeDefinition,
  fields: Record<string, string>
): string[] {
  if (isBuiltinNoteTypeId(typeId)) {
    return builtinRequiredFieldIds(typeId).filter((fieldId) => !hasFieldValue(fields[fieldId]));
  }
  return definition.fields
    .filter((field) => field.required && !hasFieldValue(fields[field.id]))
    .map((field) => field.id);
}

/** Save-gate view of a field's requiredness (drives the 필수 badge). */
export function isRequiredField(typeId: string, field: { id: string; required: boolean }): boolean {
  return isBuiltinNoteTypeId(typeId)
    ? builtinRequiredFieldIds(typeId).includes(field.id)
    : field.required;
}

/** Markdown fields whose cloze syntax is nested (D 2절 save warning). */
export function nestedClozeFields(
  definition: NoteTypeDefinition,
  fields: Record<string, string>
): string[] {
  return definition.fields
    .filter((field) => field.kind === 'markdown')
    .filter((field) => scanCloze(fields[field.id] ?? '').nested)
    .map((field) => field.id);
}

export function insertText(
  value: string,
  start: number,
  end: number,
  insertion: string
): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  return {
    value: `${value.slice(0, from)}${insertion}${value.slice(to)}`,
    caret: from + insertion.length
  };
}

export type MarkdownFormat = 'bold' | 'italic' | 'code';

/**
 * Wraps the selected Markdown text in the inline formatting markers from
 * D 3절 (strong/em/code are on the safe tag list). An empty selection inserts
 * the marker pair and puts the caret between the markers.
 */
export function wrapMarkdown(
  value: string,
  start: number,
  end: number,
  format: MarkdownFormat
): { value: string; caret: number } {
  const marker = format === 'bold' ? '**' : format === 'italic' ? '*' : '`';
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const selected = value.slice(from, to);
  if (selected.length === 0) {
    const result = insertText(value, from, to, `${marker}${marker}`);
    return { value: result.value, caret: from + marker.length };
  }
  const result = insertText(value, from, to, `${marker}${selected}${marker}`);
  return { value: result.value, caret: to + marker.length * 2 };
}

export function nextClozeOrdinal(text: string): number {
  return scanCloze(text).tokens.reduce((max, token) => Math.max(max, token.number), 0) + 1;
}

/** Wraps the selection as `{{cN::…}}`; an empty selection inserts `정답`. */
export function wrapCloze(
  value: string,
  start: number,
  end: number,
  ordinal?: number
): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, value.length));
  const to = Math.max(from, Math.min(end, value.length));
  const selected = value.slice(from, to);
  const number = ordinal ?? nextClozeOrdinal(value);
  const body = selected.length > 0 ? selected : '정답';
  return insertText(value, from, to, `{{c${number}::${body}}}`);
}

export function mediaReference(kind: 'image' | 'audio', sha256: string): string {
  return kind === 'image' ? `![첨부](/media/${sha256})` : `[sound:${sha256}]`;
}

/** Tag autocomplete over the local tag set, normalized prefix first. */
export function tagSuggestions(allTags: readonly string[], query: string, limit = 8): string[] {
  const normalized = normalizeTag(query);
  if (normalized.length === 0) return [];
  return [...new Set(allTags)]
    .filter((tag) => tag.includes(normalized))
    .sort((left, right) => {
      const leftStarts = left.startsWith(normalized) ? 0 : 1;
      const rightStarts = right.startsWith(normalized) ? 0 : 1;
      return leftStarts === rightStarts ? left.localeCompare(right) : leftStarts - rightStarts;
    })
    .slice(0, limit);
}

export function parseTagInput(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,;\n]+/)
        .map(normalizeTag)
        .filter((tag) => tag.length > 0)
    )
  ];
}
