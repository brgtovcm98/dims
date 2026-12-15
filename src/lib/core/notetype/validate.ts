/**
 * Note type definition validation (D 1절).
 *
 * Errors block saving: field naming rules, sort field, template references,
 * unbalanced condition zones, `{{@앞면}}` on the front face, and the 32KB
 * limits. Warnings are advisory: tags, attributes and CSS that DOMPurify/CS
 * sanitizing (D 4절) would remove; saving is still allowed.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition, NoteTypeField, NoteTypeTemplate } from '../../shared/types.js';
import { sanitizeCssWithFindings } from '../render/css.js';
import { isMediaPath } from '../render/media.js';
import { isAllowedSanitizeAttr, isAllowedSanitizeTag } from '../render/sanitize-rules.js';
import {
  analyzeTemplateFace,
  lineOf,
  serializeTemplateHtml,
  type TemplateFace
} from './template.js';

export const TEMPLATE_FACE_MAX_BYTES = 32 * 1024;
export const NOTE_TYPE_CSS_MAX_BYTES = 32 * 1024;

export type NoteTypeValidationCode =
  | 'fields_invalid'
  | 'field_id_empty'
  | 'field_id_duplicate'
  | 'field_name_empty'
  | 'field_name_duplicate'
  | 'field_name_invalid_character'
  | 'field_name_invalid_prefix'
  | 'field_kind_invalid'
  | 'field_required_invalid'
  | 'sort_field_missing'
  | 'sort_field_not_text'
  | 'sort_field_not_required'
  | 'templates_invalid'
  | 'templates_empty'
  | 'template_id_empty'
  | 'template_id_duplicate'
  | 'template_mode_invalid'
  | 'template_field_missing'
  | 'template_face_duplicate'
  | 'template_block_style_invalid'
  | 'template_face_empty'
  | 'template_html_too_large'
  | 'template_front_self_reference'
  | 'template_unknown_field'
  | 'template_unclosed_zone'
  | 'template_zone_mismatch'
  | 'template_empty_reference'
  | 'css_too_large'
  | 'sanitize_tag'
  | 'sanitize_attribute'
  | 'sanitize_url'
  | 'sanitize_css_directive'
  | 'sanitize_css_selector'
  | 'sanitize_css_property'
  | 'sanitize_css_url'
  | 'sanitize_css_expression';

export interface NoteTypeValidationIssue {
  code: NoteTypeValidationCode;
  message: string;
  line?: number;
  fieldId?: string;
  templateId?: string;
}

export interface NoteTypeValidationResult {
  errors: NoteTypeValidationIssue[];
  warnings: NoteTypeValidationIssue[];
}

const FIELD_KINDS = new Set(['markdown', 'image', 'audio']);
const BLOCK_STYLES = new Set(['title', 'body', 'secondary']);
const FORBIDDEN_NAME_PREFIXES = ['#', '^', '/', '@'];

/**
 * Validates a field display name against D 1절 rules (trimmed non-empty,
 * unique among the existing fields, no `{`/`}`, no forbidden prefix). Used by
 * the D10 field-add dialog before a new field id is allocated.
 */
export function validateFieldName(
  name: string,
  fields: readonly NoteTypeField[],
  excludeFieldId?: string
): NoteTypeValidationIssue[] {
  const errors: NoteTypeValidationIssue[] = [];
  const trimmed = typeof name === 'string' ? name.trim() : '';

  if (trimmed.length === 0) {
    errors.push({ code: 'field_name_empty', message: 'field name must not be empty' });
    return errors;
  }

  if (fields.some((field) => field.id !== excludeFieldId && field.name.trim() === trimmed)) {
    errors.push({
      code: 'field_name_duplicate',
      message: `duplicate field name "${trimmed}"`
    });
  }
  if (trimmed.includes('{') || trimmed.includes('}')) {
    errors.push({
      code: 'field_name_invalid_character',
      message: `field name "${trimmed}" must not contain "{" or "}"`
    });
  }
  if (FORBIDDEN_NAME_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    errors.push({
      code: 'field_name_invalid_prefix',
      message: `field name "${trimmed}" must not start with #, ^, / or @`
    });
  }
  return errors;
}

function textSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

function validateFields(fields: readonly NoteTypeField[], errors: NoteTypeValidationIssue[]) {
  const ids = new Set<string>();
  const names = new Set<string>();

  fields.forEach((field, index) => {
    if (typeof field.id !== 'string' || field.id.trim().length === 0) {
      errors.push({
        code: 'field_id_empty',
        message: `field #${index + 1} has an empty id`
      });
    } else if (ids.has(field.id)) {
      errors.push({
        code: 'field_id_duplicate',
        message: `duplicate field id "${field.id}"`,
        fieldId: field.id
      });
    } else {
      ids.add(field.id);
    }

    const name = typeof field.name === 'string' ? field.name.trim() : '';
    if (name.length === 0) {
      errors.push({
        code: 'field_name_empty',
        message: `field "#${field.id ?? index}" has an empty name`,
        fieldId: field.id
      });
    } else {
      if (names.has(name)) {
        errors.push({
          code: 'field_name_duplicate',
          message: `duplicate field name "${name}"`,
          fieldId: field.id
        });
      }
      names.add(name);

      if (name.includes('{') || name.includes('}')) {
        errors.push({
          code: 'field_name_invalid_character',
          message: `field name "${name}" must not contain "{" or "}"`,
          fieldId: field.id
        });
      }
      if (FORBIDDEN_NAME_PREFIXES.some((prefix) => name.startsWith(prefix))) {
        errors.push({
          code: 'field_name_invalid_prefix',
          message: `field name "${name}" must not start with #, ^, / or @`,
          fieldId: field.id
        });
      }
    }

    if (!FIELD_KINDS.has(field.kind)) {
      errors.push({
        code: 'field_kind_invalid',
        message: `field "${field.id}" has an unknown kind "${String(field.kind)}"`,
        fieldId: field.id
      });
    }
    if (typeof field.required !== 'boolean') {
      errors.push({
        code: 'field_required_invalid',
        message: `field "${field.id}" must define required as a boolean`,
        fieldId: field.id
      });
    }
  });

  return ids;
}

function validateSortField(
  definition: NoteTypeDefinition,
  fields: readonly NoteTypeField[],
  errors: NoteTypeValidationIssue[]
) {
  const sortField = fields.find((field) => field.id === definition.sort_field_id);
  if (sortField === undefined) {
    errors.push({
      code: 'sort_field_missing',
      message: `sort_field_id "${String(definition.sort_field_id)}" does not exist`
    });
    return;
  }
  if (sortField.kind !== 'markdown') {
    errors.push({
      code: 'sort_field_not_text',
      message: 'sort field must be a markdown field',
      fieldId: sortField.id
    });
  }
  if (!sortField.required) {
    errors.push({
      code: 'sort_field_not_required',
      message: 'sort field must be required',
      fieldId: sortField.id
    });
  }
}

interface ScannedHtmlAttribute {
  name: string;
  lower: string;
  value: string | null;
  offset: number;
}

interface ScannedHtmlTag {
  lower: string;
  offset: number;
  attributes: ScannedHtmlAttribute[];
}

function scanHtmlTags(html: string): ScannedHtmlTag[] {
  const tags: ScannedHtmlTag[] = [];
  let index = 0;

  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open < 0) break;
    index = open;

    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4);
      index = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[index + 1] === '!' || html[index + 1] === '?') {
      const end = html.indexOf('>', index + 2);
      index = end < 0 ? html.length : end + 1;
      continue;
    }
    if (html[index + 1] === '/') {
      const end = html.indexOf('>', index + 2);
      index = end < 0 ? html.length : end + 1;
      continue;
    }
    if (!/[A-Za-z]/.test(html[index + 1] ?? '')) {
      index += 1;
      continue;
    }

    const nameMatch = /^[A-Za-z][A-Za-z0-9:-]*/.exec(html.slice(index + 1));
    if (!nameMatch) {
      index += 1;
      continue;
    }

    let cursor = index + 1 + nameMatch[0].length;
    const attributes: ScannedHtmlAttribute[] = [];
    while (cursor < html.length) {
      while (cursor < html.length && /\s/.test(html[cursor]!)) cursor += 1;
      if (cursor >= html.length) break;
      const char = html[cursor]!;
      if (char === '>') {
        cursor += 1;
        break;
      }
      if (char === '/') {
        cursor += 1;
        continue;
      }
      const attributeStart = cursor;
      while (cursor < html.length && !/[\s=/>]/.test(html[cursor]!)) cursor += 1;
      if (cursor === attributeStart) {
        cursor += 1;
        continue;
      }
      const name = html.slice(attributeStart, cursor);
      while (cursor < html.length && /\s/.test(html[cursor]!)) cursor += 1;
      let value: string | null = null;
      if (html[cursor] === '=') {
        cursor += 1;
        while (cursor < html.length && /\s/.test(html[cursor]!)) cursor += 1;
        if (html[cursor] === '"' || html[cursor] === "'") {
          const quote = html[cursor]!;
          cursor += 1;
          const valueStart = cursor;
          while (cursor < html.length && html[cursor] !== quote) cursor += 1;
          value = html.slice(valueStart, cursor);
          if (cursor < html.length) cursor += 1;
        } else {
          const valueStart = cursor;
          while (cursor < html.length && !/[\s>]/.test(html[cursor]!)) cursor += 1;
          value = html.slice(valueStart, cursor);
        }
      }
      attributes.push({
        name,
        lower: name.toLowerCase(),
        value,
        offset: attributeStart
      });
    }

    tags.push({ lower: nameMatch[0].toLowerCase(), offset: index, attributes });
    index = cursor;
  }

  return tags;
}

function maskHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '));
}

/**
 * D 4절 3단계 정제에서 제거될 HTML 태그·속성·주소를 경고로 돌려준다.
 * `sanitize.ts`의 DOMPurify 허용 목록(`sanitize-rules.ts`)과 같은 기준을 쓴다.
 */
export function htmlSanitizeWarnings(html: string, templateId?: string): NoteTypeValidationIssue[] {
  const warnings: NoteTypeValidationIssue[] = [];
  const withTemplate = (issue: NoteTypeValidationIssue): NoteTypeValidationIssue =>
    templateId === undefined ? issue : { ...issue, templateId };
  const push = (code: NoteTypeValidationCode, message: string, offset: number) => {
    warnings.push(withTemplate({ code, message, line: lineOf(html, offset) }));
  };

  for (const tag of scanHtmlTags(html)) {
    if (!isAllowedSanitizeTag(tag.lower, 'html')) {
      push('sanitize_tag', `<${tag.lower}> is removed by sanitizing`, tag.offset);
    }

    for (const attribute of tag.attributes) {
      const lower = attribute.lower;
      if (/^on[a-z]/.test(lower)) {
        push(
          'sanitize_attribute',
          'event handler attributes are removed by sanitizing',
          attribute.offset
        );
        continue;
      }
      if (!isAllowedSanitizeAttr(lower, 'html')) {
        push(
          'sanitize_attribute',
          lower === 'style'
            ? 'style attributes are removed by sanitizing'
            : `attribute "${lower}" is removed by sanitizing`,
          attribute.offset
        );
        continue;
      }
      if (lower === 'src') {
        if (tag.lower !== 'img' && tag.lower !== 'audio') {
          push(
            'sanitize_attribute',
            `src attribute on <${tag.lower}> is removed by sanitizing`,
            attribute.offset
          );
        } else if (!isMediaPath((attribute.value ?? '').trim())) {
          push(
            'sanitize_url',
            `<${tag.lower}> src is limited to /media/<sha256>`,
            attribute.offset
          );
        }
      } else if (lower === 'href' && tag.lower !== 'a') {
        push(
          'sanitize_attribute',
          `href attribute on <${tag.lower}> is removed by sanitizing`,
          attribute.offset
        );
      }
    }
  }

  const masked = maskHtmlComments(html);
  for (const match of masked.matchAll(/javascript\s*:/gi)) {
    push('sanitize_url', 'javascript: URLs are removed by sanitizing', match.index ?? 0);
  }

  return warnings;
}

/**
 * D 4절 5단계 CSS 정제에서 제거될 지시어·선택자·선언·외부 url()을 경고로 돌려준다.
 * `sanitizeCssWithFindings`와 같은 파서/기준을 쓰므로 주석 속 텍스트는 오탐하지 않는다.
 */
export function cssSanitizeWarnings(css: string): NoteTypeValidationIssue[] {
  return sanitizeCssWithFindings(css).findings.map((finding) => ({
    code: finding.code,
    message: finding.message,
    line: lineOf(css, finding.offset)
  }));
}

function validateBlocksTemplate(
  template: Extract<NoteTypeTemplate, { mode: 'blocks' }>,
  fieldIds: ReadonlySet<string>,
  templateId: string,
  errors: NoteTypeValidationIssue[]
) {
  const validateFace = (face: TemplateFace) => {
    const blocks = face === 'front' ? template.front : template.back;
    const seen = new Set<string>();
    let validFields = 0;

    if (!Array.isArray(blocks)) {
      errors.push({
        code: 'template_face_empty',
        message: `template "${templateId}" has no blocks on the ${face} face`,
        templateId
      });
      return;
    }

    for (const block of blocks) {
      if (!fieldIds.has(block.field_id)) {
        errors.push({
          code: 'template_field_missing',
          message: `template "${templateId}" references missing field "${String(block.field_id)}" on the ${face} face`,
          templateId,
          fieldId: block.field_id
        });
      } else {
        validFields += 1;
      }

      if (!BLOCK_STYLES.has(block.style)) {
        errors.push({
          code: 'template_block_style_invalid',
          message: `template "${templateId}" uses an unknown block style "${String(block.style)}" on the ${face} face`,
          templateId
        });
      }

      if (seen.has(block.field_id)) {
        errors.push({
          code: 'template_face_duplicate',
          message: `template "${templateId}" repeats field "${String(block.field_id)}" on the ${face} face`,
          templateId,
          fieldId: block.field_id
        });
      }
      seen.add(block.field_id);
    }

    if (validFields === 0) {
      errors.push({
        code: 'template_face_empty',
        message: `template "${templateId}" needs at least one valid field on the ${face} face`,
        templateId
      });
    }
  };

  validateFace('front');
  validateFace('back');
}

function validateHtmlTemplate(
  template: Extract<NoteTypeTemplate, { mode: 'html' }>,
  fields: readonly NoteTypeField[],
  templateId: string,
  errors: NoteTypeValidationIssue[],
  warnings: NoteTypeValidationIssue[]
) {
  const faces: Array<[TemplateFace, string]> = [
    ['front', template.front_html ?? ''],
    ['back', template.back_html ?? '']
  ];

  for (const [face, html] of faces) {
    if (textSize(html) > TEMPLATE_FACE_MAX_BYTES) {
      errors.push({
        code: 'template_html_too_large',
        message: `template "${templateId}" ${face} HTML exceeds ${TEMPLATE_FACE_MAX_BYTES} bytes`,
        templateId
      });
    }

    const analysis = analyzeTemplateFace(html, fields, face);
    for (const issue of analysis.issues) {
      errors.push({
        code: issue.code,
        message: `${issue.message} (template "${templateId}", ${face} face)`,
        line: issue.line,
        templateId
      });
    }

    const hasFaceContent = analysis.fieldIds.length > 0;
    const backFollowsFront = face === 'back' && analysis.usesFrontReference;
    if (!hasFaceContent && !backFollowsFront) {
      errors.push({
        code: 'template_face_empty',
        message: `template "${templateId}" needs at least one valid field on the ${face} face`,
        templateId
      });
    }

    warnings.push(...htmlSanitizeWarnings(html, templateId));
  }
}

/** Validates a definition before saving. Errors block saving, warnings do not. */
export function validateNoteTypeDefinition(
  definition: NoteTypeDefinition
): NoteTypeValidationResult {
  const errors: NoteTypeValidationIssue[] = [];
  const warnings: NoteTypeValidationIssue[] = [];

  const fields = Array.isArray(definition.fields) ? definition.fields : [];
  if (!Array.isArray(definition.fields)) {
    errors.push({ code: 'fields_invalid', message: 'fields must be an array' });
  }

  const fieldIds = validateFields(fields, errors);
  validateSortField(definition, fields, errors);

  if (!Array.isArray(definition.templates)) {
    errors.push({ code: 'templates_invalid', message: 'templates must be an array' });
  } else if (definition.templates.length === 0) {
    errors.push({
      code: 'templates_empty',
      message: 'at least one template is required'
    });
  } else {
    const templateIds = new Set<string>();
    for (const template of definition.templates) {
      if (typeof template.id !== 'string' || template.id.trim().length === 0) {
        errors.push({
          code: 'template_id_empty',
          message: 'template id must not be empty'
        });
      } else if (templateIds.has(template.id)) {
        errors.push({
          code: 'template_id_duplicate',
          message: `duplicate template id "${template.id}"`,
          templateId: template.id
        });
      } else {
        templateIds.add(template.id);
      }

      if (template.mode === 'blocks') {
        validateBlocksTemplate(template, fieldIds, template.id, errors);
      } else if (template.mode === 'html') {
        validateHtmlTemplate(template, fields, template.id, errors, warnings);
      } else {
        const unknown = template as { id?: unknown };
        errors.push({
          code: 'template_mode_invalid',
          message: `template "${String(unknown.id)}" has an unknown mode`,
          templateId: typeof unknown.id === 'string' ? unknown.id : undefined
        });
      }
    }
  }

  const css = typeof definition.css === 'string' ? definition.css : '';
  if (textSize(css) > NOTE_TYPE_CSS_MAX_BYTES) {
    errors.push({
      code: 'css_too_large',
      message: `type CSS exceeds ${NOTE_TYPE_CSS_MAX_BYTES} bytes`
    });
  }
  warnings.push(...cssSanitizeWarnings(css));

  return { errors, warnings };
}

/**
 * Returns a definition with template HTML rewritten to id references, ready to
 * persist as a note_type_version. Renaming a field later no longer breaks the
 * template.
 */
export function toStoredNoteTypeDefinition(definition: NoteTypeDefinition): NoteTypeDefinition {
  return {
    ...definition,
    templates: definition.templates.map((template) =>
      template.mode === 'html'
        ? {
            ...template,
            front_html: serializeTemplateHtml(template.front_html ?? '', definition.fields),
            back_html: serializeTemplateHtml(template.back_html ?? '', definition.fields)
          }
        : template
    )
  };
}
