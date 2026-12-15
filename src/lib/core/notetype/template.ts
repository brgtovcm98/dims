/**
 * HTML/CSS template reference scanning (D 1절 "치환 문법").
 *
 * Stored templates reference fields by id (`{{f:<field_id>}}`), while the
 * editor shows names (`{{필드 이름}}`). Both forms are accepted here so a draft
 * can be validated before it is serialized.
 *
 * Pure TypeScript: no DOM, Node, SvelteKit or DB imports.
 */
import type { NoteTypeField, NoteTypeTemplate } from '../../shared/types.js';

export type TemplateFace = 'front' | 'back';

export type TemplateIssueCode =
  | 'template_unknown_field'
  | 'template_unclosed_zone'
  | 'template_zone_mismatch'
  | 'template_front_self_reference'
  | 'template_empty_reference';

export interface TemplateIssue {
  code: TemplateIssueCode;
  message: string;
  line: number;
  reference?: string;
}

export interface TemplateAnalysis {
  /** Field ids referenced by value or condition zones, in first-seen order. */
  fieldIds: string[];
  /** Whether the face uses the `{{@앞면}}` (front) placeholder. */
  usesFrontReference: boolean;
  issues: TemplateIssue[];
}

const TOKEN_PATTERN = /\{\{([^{}]*)\}\}/g;

export function lineOf(text: string, index: number): number {
  let line = 1;
  const end = Math.min(index, text.length);
  for (let cursor = 0; cursor < end; cursor += 1) {
    const char = text[cursor];
    if (char === '\r') {
      if (text[cursor + 1] === '\n' && cursor + 1 < end) cursor += 1;
      line += 1;
    } else if (char === '\n') {
      line += 1;
    }
  }
  return line;
}

/**
 * Templates that reference a field by id (block placement or HTML value/zone
 * references). D 1절: field deletion is blocked while any template references
 * it, and the UI lists those templates.
 */
export function templatesReferencingField(
  definition: {
    fields: readonly NoteTypeField[];
    templates: readonly NoteTypeTemplate[];
  },
  fieldId: string
): NoteTypeTemplate[] {
  return definition.templates.filter((template) => {
    if (template.mode === 'blocks') {
      return (
        template.front.some((block) => block.field_id === fieldId) ||
        template.back.some((block) => block.field_id === fieldId)
      );
    }
    const front = analyzeTemplateFace(template.front_html ?? '', definition.fields, 'front');
    const back = analyzeTemplateFace(template.back_html ?? '', definition.fields, 'back');
    return front.fieldIds.includes(fieldId) || back.fieldIds.includes(fieldId);
  });
}

export function buildFieldNameMap(fields: readonly NoteTypeField[]): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const field of fields) {
    const name = field.name.trim();
    if (name.length > 0 && !map.has(name)) {
      map.set(name, field.id);
    }
  }
  return map;
}

interface ResolvedReference {
  id: string | undefined;
  key: string;
  raw: string;
}

function resolveReference(
  raw: string,
  nameToId: ReadonlyMap<string, string>,
  fieldIds: ReadonlySet<string>
): ResolvedReference {
  const reference = raw.trim();
  if (reference.length === 0) {
    return { id: undefined, key: 'unresolved:', raw: reference };
  }

  if (reference.startsWith('f:')) {
    const id = reference.slice(2).trim();
    return {
      id: fieldIds.has(id) ? id : undefined,
      key: `id:${id}`,
      raw: reference
    };
  }

  if (fieldIds.has(reference)) {
    return { id: reference, key: `id:${reference}`, raw: reference };
  }

  const byName = nameToId.get(reference);
  if (byName !== undefined) {
    return { id: byName, key: `id:${byName}`, raw: reference };
  }

  return { id: undefined, key: `unresolved:${reference}`, raw: reference };
}

function unknownFieldIssue(reference: string, line: number): TemplateIssue {
  return {
    code: 'template_unknown_field',
    message: `unknown field reference "{{${reference}}}"`,
    line,
    reference
  };
}

/**
 * Scans one HTML face. Unbalanced/mismatched condition zones, unknown field
 * references, `{{@앞면}}` on the front face and empty references are reported
 * with 1-based line numbers.
 */
export function analyzeTemplateFace(
  html: string,
  fields: readonly NoteTypeField[],
  face: TemplateFace
): TemplateAnalysis {
  const nameToId = buildFieldNameMap(fields);
  const fieldIds = new Set(fields.map((field) => field.id));
  const referenced = new Set<string>();
  const issues: TemplateIssue[] = [];
  const zones: Array<{ key: string; reference: string; line: number }> = [];
  let usesFrontReference = false;

  for (const match of html.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0;
    const line = lineOf(html, index);
    const content = match[1].trim();

    if (content.length === 0) {
      issues.push({
        code: 'template_empty_reference',
        message: 'empty template reference',
        line
      });
      continue;
    }

    if (content.startsWith('@')) {
      if (content === '@앞면') {
        usesFrontReference = true;
        if (face === 'front') {
          issues.push({
            code: 'template_front_self_reference',
            message: '{{@앞면}} can only be used on the back face',
            line,
            reference: content
          });
        }
      } else if (content !== '@덱' && content !== '@태그') {
        issues.push(unknownFieldIssue(content, line));
      }
      continue;
    }

    if (content.startsWith('/')) {
      const closing = resolveReference(content.slice(1), nameToId, fieldIds);
      const open = zones.at(-1);
      if (open === undefined) {
        issues.push({
          code: 'template_zone_mismatch',
          message: `unexpected closing zone "{{${content}}}"`,
          line,
          reference: content
        });
      } else if (open.key !== closing.key) {
        issues.push({
          code: 'template_zone_mismatch',
          message: `closing zone "{{${content}}}" does not match "{{${open.reference}}}" opened on line ${open.line}`,
          line,
          reference: content
        });
      } else {
        zones.pop();
      }
      continue;
    }

    if (content.startsWith('#') || content.startsWith('^')) {
      const resolved = resolveReference(content.slice(1), nameToId, fieldIds);
      if (resolved.id === undefined) {
        issues.push(unknownFieldIssue(content.slice(1), line));
      } else {
        referenced.add(resolved.id);
      }
      zones.push({ key: resolved.key, reference: content, line });
      continue;
    }

    const resolved = resolveReference(content, nameToId, fieldIds);
    if (resolved.id === undefined) {
      issues.push(unknownFieldIssue(content, line));
    } else {
      referenced.add(resolved.id);
    }
  }

  for (const zone of zones) {
    issues.push({
      code: 'template_unclosed_zone',
      message: `zone "{{${zone.reference}}}" opened on line ${zone.line} is not closed`,
      line: zone.line,
      reference: zone.reference
    });
  }

  return {
    fieldIds: [...referenced],
    usesFrontReference,
    issues
  };
}

/**
 * Rewrites display-name references to stored id references:
 * `{{앞면}}` -> `{{f:front}}`, `{{#앞면}}` -> `{{#f:front}}`.
 * Unknown names and `{{@...}}` placeholders are left untouched so validation
 * can report them.
 */
export function serializeTemplateHtml(html: string, fields: readonly NoteTypeField[]): string {
  const nameToId = buildFieldNameMap(fields);

  return html.replace(TOKEN_PATTERN, (raw, content: string) => {
    const reference = content.trim();
    if (reference.length === 0 || reference.startsWith('@')) {
      return raw;
    }

    let prefix = '';
    let body = reference;
    if (body.startsWith('#') || body.startsWith('^') || body.startsWith('/')) {
      prefix = body[0];
      body = body.slice(1).trim();
    }

    if (body.startsWith('f:')) {
      return raw;
    }

    const id = nameToId.get(body);
    if (id === undefined) {
      return raw;
    }

    return `{{${prefix}f:${id}}}`;
  });
}

/**
 * Rewrites stored id references back to editor display names:
 * `{{f:front}}` -> `{{앞면}}`, `{{#f:front}}` -> `{{#앞면}}`.
 * Unknown ids and `{{@...}}` placeholders are left untouched so validation
 * can report them.
 */
export function decompileTemplateHtml(stored: string, fields: readonly NoteTypeField[]): string {
  const idToName = new Map<string, string>();
  for (const field of fields) {
    const name = field.name.trim();
    if (name.length > 0 && !idToName.has(field.id)) {
      idToName.set(field.id, name);
    }
  }

  return stored.replace(TOKEN_PATTERN, (raw, content: string) => {
    const reference = content.trim();
    if (reference.length === 0 || reference.startsWith('@')) {
      return raw;
    }

    let prefix = '';
    let body = reference;
    if (body.startsWith('#') || body.startsWith('^') || body.startsWith('/')) {
      prefix = body[0];
      body = body.slice(1).trim();
    }

    if (!body.startsWith('f:')) {
      return raw;
    }

    const id = body.slice(2).trim();
    const name = idToName.get(id);
    if (name === undefined) {
      return raw;
    }

    return `{{${prefix}${name}}}`;
  });
}
