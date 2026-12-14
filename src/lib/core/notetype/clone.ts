/**
 * Clones a note type definition with fresh field and template ids (D 1절).
 *
 * Built-in types are duplicated into editable custom types: static block
 * templates and fields are carried over, and every internal id reference
 * (blocks, sort field, stored HTML `{{f:<id>}}` tokens including zones) is
 * rewritten to the new ids. Cloze substitution and typed comparison remain
 * built-in-only behavior; the caller warns before duplicating those types.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition, NoteTypeTemplate } from '../../shared/types.js';

const TOKEN_PATTERN = /\{\{([^{}]*)\}\}/g;

function rewriteHtmlFieldIds(
  html: string,
  fieldIdMap: ReadonlyMap<string, string>,
  nameToId: ReadonlyMap<string, string>
): string {
  return html.replace(TOKEN_PATTERN, (raw, content: string) => {
    const reference = content.trim();
    if (reference.length === 0 || reference.startsWith('@')) return raw;

    let prefix = '';
    let body = reference;
    if (body.startsWith('#') || body.startsWith('^') || body.startsWith('/')) {
      prefix = body[0];
      body = body.slice(1).trim();
    }

    if (body.startsWith('f:')) {
      const oldId = body.slice(2).trim();
      const next = fieldIdMap.get(oldId);
      return next === undefined ? raw : `{{${prefix}f:${next}}}`;
    }

    const mapped = fieldIdMap.get(body) ?? fieldIdMap.get(nameToId.get(body) ?? '');
    return mapped === undefined ? raw : `{{${prefix}f:${mapped}}}`;
  });
}

/**
 * Creates a deep copy with new ids from `newId`. The callback is called once
 * per field and once per template, so callers can pass a UUIDv7 generator.
 */
export function cloneDefinitionWithNewIds(
  definition: NoteTypeDefinition,
  newId: () => string
): NoteTypeDefinition {
  const fieldIdMap = new Map<string, string>();
  const nameToId = new Map<string, string>();
  for (const field of definition.fields) {
    nameToId.set(field.name, field.id);
  }

  const fields = definition.fields.map((field) => {
    const id = newId();
    fieldIdMap.set(field.id, id);
    return { ...field, id };
  });

  const templates: NoteTypeTemplate[] = definition.templates.map((template) => {
    const id = newId();
    if (template.mode === 'blocks') {
      return {
        ...template,
        id,
        front: template.front.map((block) => ({
          ...block,
          field_id: fieldIdMap.get(block.field_id) ?? block.field_id
        })),
        back: template.back.map((block) => ({
          ...block,
          field_id: fieldIdMap.get(block.field_id) ?? block.field_id
        }))
      };
    }
    return {
      ...template,
      id,
      front_html: rewriteHtmlFieldIds(template.front_html ?? '', fieldIdMap, nameToId),
      back_html: rewriteHtmlFieldIds(template.back_html ?? '', fieldIdMap, nameToId)
    };
  });

  return {
    fields,
    sort_field_id: fieldIdMap.get(definition.sort_field_id) ?? definition.sort_field_id,
    templates,
    css: definition.css ?? ''
  };
}
