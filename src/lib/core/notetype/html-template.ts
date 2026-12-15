/**
 * HTML/CSS template editor logic (D 1·4절, H P09 HTML/CSS 방식, J 8절).
 *
 * Pure TypeScript: starter code from blocks or fields, HTML → blocks preview,
 * cursor field-reference insertion, and line-numbered compile errors/warnings
 * shared with definition validation. No DOM, Node, SvelteKit or DB imports.
 */
import type {
  BlockStyle,
  NoteTypeBlock,
  NoteTypeField,
  NoteTypeTemplateHtml
} from '../../shared/types.js';
import { analyzeTemplateFace, serializeTemplateHtml, type TemplateFace } from './template.js';
import {
  NOTE_TYPE_CSS_MAX_BYTES,
  TEMPLATE_FACE_MAX_BYTES,
  cssSanitizeWarnings,
  htmlSanitizeWarnings,
  type NoteTypeValidationCode
} from './validate.js';

export const STARTER_CARD_CSS = `.card {
  font-family: var(--dims-font);
  color: var(--dims-ink);
  font-size: var(--dims-text-lg);
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.block + .block {
  margin-top: 0.9em;
}

.block-title {
  font-size: 1.35em;
  font-weight: 700;
}

.block-secondary {
  color: var(--dims-ink-muted);
  font-size: 0.92em;
}`;

export interface StarterTemplateCode {
  frontHtml: string;
  backHtml: string;
  css: string;
}

export interface StarterTemplateInput {
  fields: readonly NoteTypeField[];
  /** When present, converts this block layout; otherwise uses sort/required fields. */
  blocks?: {
    front: readonly NoteTypeBlock[];
    back: readonly NoteTypeBlock[];
  };
  sortFieldId?: string;
}

function blockHtml(
  block: NoteTypeBlock,
  fieldsById: ReadonlyMap<string, NoteTypeField>
): string | null {
  const field = fieldsById.get(block.field_id);
  if (!field) return null;
  const style: BlockStyle = block.style;
  return `<div class="block block-${style}">{{${field.name.trim()}}}</div>`;
}

function blocksToHtml(blocks: readonly NoteTypeBlock[], fields: readonly NoteTypeField[]): string {
  const fieldsById = new Map(fields.map((field) => [field.id, field]));
  return blocks
    .map((block) => blockHtml(block, fieldsById))
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** Converts an existing block layout into HTML/CSS starter code (D 1절). */
export function starterTemplateFromBlocks(
  blocks: { front: readonly NoteTypeBlock[]; back: readonly NoteTypeBlock[] },
  fields: readonly NoteTypeField[]
): StarterTemplateCode {
  return {
    frontHtml: blocksToHtml(blocks.front, fields),
    backHtml: blocksToHtml(blocks.back, fields),
    css: STARTER_CARD_CSS
  };
}

/**
 * Starter code for a brand-new HTML template (D 1절): the sort field goes on
 * the front and the remaining required fields go on the back.
 */
export function starterTemplateFromFields(
  fields: readonly NoteTypeField[],
  sortFieldId?: string
): StarterTemplateCode {
  const sortField =
    (sortFieldId !== undefined ? fields.find((field) => field.id === sortFieldId) : undefined) ??
    fields.find((field) => field.required) ??
    fields[0];
  const frontBlocks: NoteTypeBlock[] = sortField ? [{ field_id: sortField.id, style: 'body' }] : [];
  const backBlocks: NoteTypeBlock[] = fields
    .filter((field) => field.required && field.id !== sortField?.id)
    .map((field) => ({ field_id: field.id, style: 'body' }));

  return {
    frontHtml: blocksToHtml(frontBlocks, fields),
    backHtml: blocksToHtml(backBlocks, fields),
    css: STARTER_CARD_CSS
  };
}

/** Dispatch for block conversion or field-based template creation. */
export function starterTemplate(input: StarterTemplateInput): StarterTemplateCode {
  if (input.blocks) {
    return starterTemplateFromBlocks(input.blocks, input.fields);
  }
  return starterTemplateFromFields(input.fields, input.sortFieldId);
}

export interface HtmlToBlocksPreview {
  front: NoteTypeBlock[];
  back: NoteTypeBlock[];
  frontLineCount: number;
  backLineCount: number;
  /** HTML lines discarded from both faces (`frontHtml` + `backHtml`). */
  lineCount: number;
  /** Distinct field ids referenced in first-seen order (front then back). */
  fieldIds: string[];
  fieldCount: number;
  blockCount: number;
}

function codeLineCount(text: string): number {
  if (text.length === 0) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

/** Start offset of a 1-based line, using the same line breaks as the gutter. */
export function lineStartOffset(text: string, line: number): number {
  if (line <= 1) return 0;
  let currentLine = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\r') {
      if (text[index + 1] === '\n') index += 1;
      currentLine += 1;
      if (currentLine === line) return index + 1;
    } else if (char === '\n') {
      currentLine += 1;
      if (currentLine === line) return index + 1;
    }
  }
  return text.length;
}

/**
 * Preview for switching an HTML template back to blocks (D 1절, H P09):
 * referenced fields become body blocks in first-seen order per face, plus the
 * counts shown in the confirmation dialog. The note type CSS is intentionally
 * not part of this result: callers must keep it untouched.
 */
export function htmlToBlocksPreview(
  frontHtml: string,
  backHtml: string,
  fields: readonly NoteTypeField[]
): HtmlToBlocksPreview {
  const frontAnalysis = analyzeTemplateFace(frontHtml, fields, 'front');
  const backAnalysis = analyzeTemplateFace(backHtml, fields, 'back');
  const front: NoteTypeBlock[] = frontAnalysis.fieldIds.map((field_id) => ({
    field_id,
    style: 'body'
  }));
  const back: NoteTypeBlock[] = backAnalysis.fieldIds.map((field_id) => ({
    field_id,
    style: 'body'
  }));
  const fieldIds = [...new Set([...frontAnalysis.fieldIds, ...backAnalysis.fieldIds])];
  const frontLineCount = codeLineCount(frontHtml);
  const backLineCount = codeLineCount(backHtml);

  return {
    front,
    back,
    frontLineCount,
    backLineCount,
    lineCount: frontLineCount + backLineCount,
    fieldIds,
    fieldCount: fieldIds.length,
    blockCount: front.length + back.length
  };
}

/** HTML → blocks conversion without the confirmation counts. */
export function templateToBlocks(
  template: Pick<NoteTypeTemplateHtml, 'front_html' | 'back_html'>,
  fields: readonly NoteTypeField[]
): { front: NoteTypeBlock[]; back: NoteTypeBlock[] } {
  const preview = htmlToBlocksPreview(template.front_html, template.back_html, fields);
  return { front: preview.front, back: preview.back };
}

export interface TextSelectionResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return length;
  return Math.max(0, Math.min(Math.trunc(index), length));
}

/** Replaces the selection (or inserts at the cursor) and returns the new caret. */
export function insertTextAtSelection(
  source: string,
  selectionStart: number,
  selectionEnd: number,
  insertion: string
): TextSelectionResult {
  const first = clampIndex(selectionStart, source.length);
  const second = clampIndex(selectionEnd, source.length);
  const from = Math.min(first, second);
  const to = Math.max(first, second);
  const caret = from + insertion.length;
  return {
    value: `${source.slice(0, from)}${insertion}${source.slice(to)}`,
    selectionStart: caret,
    selectionEnd: caret
  };
}

/** Inserts `{{필드 이름}}` at the cursor/selection (H P09, J 8절). */
export function insertFieldReference(
  source: string,
  selectionStart: number,
  selectionEnd: number,
  field: Pick<NoteTypeField, 'name'> | string
): TextSelectionResult {
  const name = (typeof field === 'string' ? field : field.name).trim();
  return insertTextAtSelection(source, selectionStart, selectionEnd, `{{${name}}}`);
}

export type TemplateCodeSection = 'front' | 'back' | 'css';
export type TemplateCodeSeverity = 'error' | 'warning';

export interface TemplateCodeIssue {
  severity: TemplateCodeSeverity;
  section: TemplateCodeSection;
  code: NoteTypeValidationCode;
  message: string;
  /** 1-based line in that section's code. */
  line: number;
  reference?: string;
}

export interface CompileTemplateResult {
  stored: string;
  fieldIds: string[];
  usesFrontReference: boolean;
  errors: TemplateCodeIssue[];
  warnings: TemplateCodeIssue[];
}

export interface TemplateCodeInput {
  fields: readonly NoteTypeField[];
  frontHtml: string;
  backHtml: string;
  css?: string;
  /** Optional template id appended to messages, matching definition validation. */
  templateId?: string;
}

export interface TemplateCodeAnalysis {
  issues: TemplateCodeIssue[];
  errors: TemplateCodeIssue[];
  warnings: TemplateCodeIssue[];
  front: CompileTemplateResult;
  back: CompileTemplateResult;
}

function textSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

function faceLabel(face: TemplateFace): string {
  return face === 'front' ? '앞면' : '뒷면';
}

function compileFace(
  source: string,
  fields: readonly NoteTypeField[],
  face: TemplateFace,
  templateId?: string
): CompileTemplateResult {
  const analysis = analyzeTemplateFace(source, fields, face);
  const scope = templateId === undefined ? '' : ` (템플릿 "${templateId}", ${faceLabel(face)})`;
  const errors: TemplateCodeIssue[] = analysis.issues.map((issue) => ({
    severity: 'error',
    section: face,
    code: issue.code,
    message: `${issue.message}${scope}`,
    line: issue.line,
    ...(issue.reference !== undefined ? { reference: issue.reference } : {})
  }));

  if (textSize(source) > TEMPLATE_FACE_MAX_BYTES) {
    errors.push({
      severity: 'error',
      section: face,
      code: 'template_html_too_large',
      message:
        templateId === undefined
          ? `${faceLabel(face)} HTML이 ${TEMPLATE_FACE_MAX_BYTES}바이트를 넘습니다.`
          : `템플릿 "${templateId}"의 ${faceLabel(face)} HTML이 ${TEMPLATE_FACE_MAX_BYTES}바이트를 넘습니다.`,
      line: 1
    });
  }

  const hasFaceContent = analysis.fieldIds.length > 0;
  const backFollowsFront = face === 'back' && analysis.usesFrontReference;
  if (!hasFaceContent && !backFollowsFront) {
    errors.push({
      severity: 'error',
      section: face,
      code: 'template_face_empty',
      message:
        templateId === undefined
          ? `${faceLabel(face)}에 유효한 필드가 하나 이상 필요합니다.`
          : `템플릿 "${templateId}"의 ${faceLabel(face)}에 유효한 필드가 하나 이상 필요합니다.`,
      line: 1
    });
  }

  const warnings: TemplateCodeIssue[] = htmlSanitizeWarnings(source, templateId).map((issue) => ({
    severity: 'warning',
    section: face,
    code: issue.code,
    message: issue.message,
    line: issue.line ?? 1
  }));

  return {
    stored: serializeTemplateHtml(source, fields),
    fieldIds: analysis.fieldIds,
    usesFrontReference: analysis.usesFrontReference,
    errors,
    warnings
  };
}

/** Per-face editor compile: display names -> stored ids plus line-numbered issues. */
export function compileTemplate(
  source: string,
  fields: readonly NoteTypeField[],
  face: TemplateFace,
  templateId?: string
): CompileTemplateResult {
  return compileFace(source, fields, face, templateId);
}

/**
 * Whole-editor analysis for the HTML/CSS tabs. Errors keep the same D 1절
 * saving rules as `validateNoteTypeDefinition`; sanitizing removals are
 * warnings. Every issue carries its face/CSS section and 1-based line number.
 */
export function analyzeTemplateCode(input: TemplateCodeInput): TemplateCodeAnalysis {
  const css = input.css ?? '';
  const front = compileFace(input.frontHtml, input.fields, 'front', input.templateId);
  const back = compileFace(input.backHtml, input.fields, 'back', input.templateId);

  const cssErrors: TemplateCodeIssue[] = [];
  if (textSize(css) > NOTE_TYPE_CSS_MAX_BYTES) {
    cssErrors.push({
      severity: 'error',
      section: 'css',
      code: 'css_too_large',
      message: `유형 CSS가 ${NOTE_TYPE_CSS_MAX_BYTES}바이트를 넘습니다.`,
      line: 1
    });
  }
  const cssWarnings: TemplateCodeIssue[] = cssSanitizeWarnings(css).map((issue) => ({
    severity: 'warning',
    section: 'css',
    code: issue.code,
    message: issue.message,
    line: issue.line ?? 1
  }));

  const errors = [...front.errors, ...back.errors, ...cssErrors];
  const warnings = [...front.warnings, ...back.warnings, ...cssWarnings];
  return {
    issues: [...errors, ...warnings],
    errors,
    warnings,
    front,
    back
  };
}
