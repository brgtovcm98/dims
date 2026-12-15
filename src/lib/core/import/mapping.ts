/**
 * Header auto-mapping and column mapping validation (D 5절, E 2절).
 *
 * Built-in note types accept field ids, display names and the documented
 * Korean/English aliases (`front`/`앞면`, `back`/`뒷면`, `tag`/`태그`).
 * User-defined types only auto-map when the header uniquely matches a field
 * display name (or immutable field id). Mapping rules are validated before any
 * preview or run so duplicate links and missing required fields stop the flow.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition } from '../../shared/types.js';
import type { ColumnMap } from '../../shared/schema/import.js';
import { isBuiltinNoteTypeId } from '../notetype/builtins.js';
import type { ImportColumn } from './parse.js';

const TAG_HEADERS = new Set(['tag', '태그']);

/** Documented aliases for built-in field ids (D 5절). */
const BUILTIN_FIELD_ALIASES: Record<string, readonly string[]> = {
  front: ['front', '앞면'],
  back: ['back', '뒷면'],
  memo: ['memo', '메모'],
  text: ['text', '내용'],
  answer: ['answer', '정답']
};

function normalizeHeader(value: string): string {
  return value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Required columns for import (D 5절 built-ins, D 1절 custom `required`). */
export function importRequiredFieldIds(
  notetypeId: string,
  definition: NoteTypeDefinition
): string[] {
  if (isBuiltinNoteTypeId(notetypeId)) {
    switch (notetypeId) {
      case 'basic':
      case 'reversed':
        return ['front'];
      case 'cloze':
        return ['text'];
      case 'type':
        return ['front', 'answer'];
      default:
        return [];
    }
  }
  return definition.fields.filter((field) => field.required).map((field) => field.id);
}

/**
 * Suggests a mapping for each column based on the header row. Headerless
 * files return all `ignore`. A field is auto-mapped at most once.
 */
export function suggestMapping(
  columns: readonly ImportColumn[],
  definition: NoteTypeDefinition,
  notetypeId: string
): ColumnMap[] {
  const builtin = isBuiltinNoteTypeId(notetypeId);
  const assignedFields = new Set<string>();

  return columns.map((column) => {
    if (column.header === null) {
      return { kind: 'ignore' };
    }

    const header = normalizeHeader(column.header);
    if (header.length === 0) {
      return { kind: 'ignore' };
    }

    const fieldMatches = definition.fields.filter((field) => {
      const candidates = new Set<string>([normalizeHeader(field.id), normalizeHeader(field.name)]);
      if (builtin) {
        const aliases = BUILTIN_FIELD_ALIASES[field.id];
        if (aliases) {
          for (const alias of aliases) {
            candidates.add(normalizeHeader(alias));
          }
        }
      }
      return candidates.has(header);
    });

    const isTagHeader = TAG_HEADERS.has(header);
    if (fieldMatches.length === 1) {
      const field = fieldMatches[0];
      if (!assignedFields.has(field.id)) {
        assignedFields.add(field.id);
        return { kind: 'field', field_id: field.id };
      }
      return { kind: 'ignore' };
    }

    if (fieldMatches.length === 0 && isTagHeader) {
      return { kind: 'tags' };
    }

    // Ambiguous header (matches multiple fields or both a field and tag).
    return { kind: 'ignore' };
  });
}

export type MappingValidationCode =
  'mapping_length' | 'unknown_field' | 'duplicate_field' | 'missing_required_field';

export interface MappingValidationError {
  code: MappingValidationCode;
  message: string;
  field_id?: string;
  index?: number;
}

export function validateImportMapping(input: {
  definition: NoteTypeDefinition;
  notetype_id: string;
  column_count: number;
  mapping: readonly ColumnMap[];
}): { ok: boolean; errors: MappingValidationError[] } {
  const errors: MappingValidationError[] = [];
  const knownFields = new Map(input.definition.fields.map((field) => [field.id, field] as const));

  if (input.mapping.length !== input.column_count) {
    errors.push({
      code: 'mapping_length',
      message: `mapping must have ${input.column_count} entries, received ${input.mapping.length}`
    });
  }

  const mappedFields = new Set<string>();

  input.mapping.forEach((entry, index) => {
    if (entry.kind !== 'field') {
      return;
    }
    if (!knownFields.has(entry.field_id)) {
      errors.push({
        code: 'unknown_field',
        message: `unknown field "${entry.field_id}" at column ${index}`,
        field_id: entry.field_id,
        index
      });
      return;
    }
    if (mappedFields.has(entry.field_id)) {
      errors.push({
        code: 'duplicate_field',
        message: `field "${entry.field_id}" is mapped more than once`,
        field_id: entry.field_id,
        index
      });
      return;
    }
    mappedFields.add(entry.field_id);
  });

  for (const fieldId of importRequiredFieldIds(input.notetype_id, input.definition)) {
    if (!mappedFields.has(fieldId)) {
      errors.push({
        code: 'missing_required_field',
        message: `required field "${fieldId}" is not mapped`,
        field_id: fieldId
      });
    }
  }

  return { ok: errors.length === 0, errors };
}
