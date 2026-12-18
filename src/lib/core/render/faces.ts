/**
 * Step 1 (`docs/D 4절`): compose front/back Markdown for built-in and custom
 * note types, then convert to HTML (step 2, `markdown.ts`).
 *
 * The browser sanitizes the result (`sanitize.ts`) and renders it into a Shadow
 * DOM (`CardView`, M3). Server code only calls this to prepare HTML strings.
 */
import { hasFieldValue } from '../text/plain.js';
import { renderClozeFace } from './cloze.js';
import { markdownToHtml } from './markdown.js';
import { mediaFieldHtml, replaceSoundTokens } from './media.js';
import { renderTemplate, type TemplateContext } from './template.js';
import type {
  BuiltinRenderInput,
  BlockStyle,
  CustomRenderInput,
  RenderFacesResult,
  RenderField,
  RenderInput,
  RenderNoteTypeDefinition,
  RenderTemplate,
  RenderWarning
} from './types.js';

export function renderFaces(input: RenderInput): RenderFacesResult {
  if ('definition' in input) {
    return renderCustomFaces(input);
  }
  return renderBuiltinFaces(input);
}

/** Card root wrapper convention used by `CardView` (docs/D 4절 5단계). */
export function wrapCardFace(face: 'front' | 'back', innerHtml: string): string {
  return `<div class="card ${face}">${innerHtml}</div>`;
}

function renderBuiltinFaces(input: BuiltinRenderInput): RenderFacesResult {
  const values = input.fields;
  const memo = values.memo ?? '';
  const memoBlock = renderMemoBlock(memo);

  switch (input.noteType) {
    case 'basic': {
      return {
        mode: 'blocks',
        front: markdownBlock('body', values.front ?? ''),
        back: markdownBlock('body', values.back ?? '') + memoBlock,
        warnings: []
      };
    }
    case 'reversed': {
      const front = values.front ?? '';
      const back = values.back ?? '';
      if (input.cardOrd === 1) {
        return {
          mode: 'blocks',
          front: markdownBlock('body', back),
          back: markdownBlock('body', front) + memoBlock,
          warnings: []
        };
      }
      return {
        mode: 'blocks',
        front: markdownBlock('body', front),
        back: markdownBlock('body', back) + memoBlock,
        warnings: []
      };
    }
    case 'cloze': {
      const cloze = renderClozeFace(values.text ?? '', input.cardOrd);
      const back = clozeBackParts(cloze, memo);
      return {
        mode: 'blocks',
        front: markdownBlock('body', cloze.front),
        back: back.sentence + back.memo,
        warnings: cloze.warnings
      };
    }
    case 'type': {
      return {
        mode: 'blocks',
        front: markdownBlock('body', values.front ?? ''),
        back: markdownBlock('body', values.answer ?? '') + memoBlock,
        warnings: []
      };
    }
  }
}

export interface ClozeBackParts {
  sentence: string;
  memo: string;
  warnings: RenderWarning[];
}

/**
 * Cloze back pieces for the study card (H P03, J 8절): the filled sentence and
 * the optional memo block are rendered separately so the UI can place the
 * divider and memo hierarchy between them. `renderFaces` still concatenates the
 * same two strings for its golden `back` output.
 */
export function renderClozeBackParts(
  fields: Record<string, string | undefined>,
  cardOrd: number
): ClozeBackParts {
  const cloze = renderClozeFace(fields.text ?? '', cardOrd);
  return { ...clozeBackParts(cloze, fields.memo ?? ''), warnings: cloze.warnings };
}

function clozeBackParts(
  cloze: ReturnType<typeof renderClozeFace>,
  memo: string
): { sentence: string; memo: string } {
  return {
    sentence: markdownBlock('body', cloze.back),
    memo: renderMemoBlock(memo)
  };
}

function renderMemoBlock(markdown: string): string {
  return markdown.trim() ? markdownBlock('secondary', markdown) : '';
}

function renderCustomFaces(input: CustomRenderInput): RenderFacesResult {
  const definition = input.definition;
  const template = findTemplate(definition, input.templateId);
  const fieldsById = new Map(definition.fields.map((field) => [field.id, field]));
  const fieldHtmlById = new Map<string, string>();
  const hasValueById = new Map<string, boolean>();

  for (const field of definition.fields) {
    const raw = input.fields[field.id] ?? '';
    fieldHtmlById.set(field.id, fieldHtml(field, raw));
    hasValueById.set(field.id, hasFieldValue(raw));
  }

  if (template.mode === 'blocks') {
    return {
      mode: 'blocks',
      front: composeBlocks(template.front, fieldsById, fieldHtmlById, hasValueById),
      back: composeBlocks(template.back, fieldsById, fieldHtmlById, hasValueById),
      warnings: []
    };
  }

  const context: TemplateContext = {
    fieldHtmlById,
    fieldIdByName: new Map(definition.fields.map((field) => [field.name, field.id])),
    hasValueById,
    frontHtml: '',
    deckName: input.deckName,
    tags: input.tags
  };

  const front = renderTemplate(template.front_html, context);
  const back = renderTemplate(template.back_html, { ...context, frontHtml: front });

  return { mode: 'html', front, back, warnings: [] };
}

function findTemplate(definition: RenderNoteTypeDefinition, templateId: string): RenderTemplate {
  const template = definition.templates.find((candidate) => candidate.id === templateId);
  if (!template) {
    throw new Error(`Unknown template "${templateId}" for note type`);
  }
  return template;
}

function composeBlocks(
  blocks: readonly { field_id: string; style: BlockStyle }[],
  fieldsById: ReadonlyMap<string, RenderField>,
  fieldHtmlById: ReadonlyMap<string, string>,
  hasValueById: ReadonlyMap<string, boolean>
): string {
  let output = '';
  for (const block of blocks) {
    const field = fieldsById.get(block.field_id);
    if (!field) continue;
    if (hasValueById.get(field.id) !== true) continue;
    const html = fieldHtmlById.get(field.id) ?? '';
    if (!html) continue;
    output += blockHtml(block.style, html);
  }
  return output;
}

function fieldHtml(field: RenderField, raw: string): string {
  if (field.kind === 'image') {
    return mediaFieldHtml('image', raw);
  }
  if (field.kind === 'audio') {
    return mediaFieldHtml('audio', raw);
  }
  return markdownToHtml(replaceSoundTokens(raw));
}

function markdownBlock(style: BlockStyle, markdown: string): string {
  if (!markdown.trim()) return '';
  return blockHtml(style, markdownToHtml(replaceSoundTokens(markdown)));
}

function blockHtml(style: BlockStyle, innerHtml: string): string {
  return `<div class="block block-${style}">${innerHtml}</div>`;
}
