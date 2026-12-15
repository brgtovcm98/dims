/**
 * P09 block-template editing helpers (D 1절, H P09, J 8절).
 *
 * Every mutation is pure and returns a new NoteTypeDefinition; inputs are
 * never mutated. New template ids use monotonic UUIDv7 and are never reused
 * after deletion (D 1절 "버전", AGENTS.md 식별자 규칙).
 */
import type {
  BlockStyle,
  NoteTypeBlock,
  NoteTypeDefinition,
  NoteTypeField,
  NoteTypeTemplate,
  NoteTypeTemplateBlocks,
  NoteTypeTemplateHtml
} from '#lib/shared/types.js';
import { uuidv7 } from '#lib/core/ids/uuidv7.js';
import { renderFaces, type RenderFacesResult } from '#lib/core/render/index.js';
import { hasFieldValue } from '#lib/core/text/plain.js';

export type TemplateFace = 'front' | 'back';

export const BLOCK_STYLES: readonly { id: BlockStyle; label: string }[] = [
  { id: 'title', label: '제목' },
  { id: 'body', label: '본문' },
  { id: 'secondary', label: '보조' }
];

export interface TemplateMutationResult {
  definition: NoteTypeDefinition;
  /** Affected or selected template id after the mutation. */
  templateId: string;
}

export interface AddBlockOptions {
  style?: BlockStyle;
  /** Insertion index in the target face (default: append). */
  index?: number;
}

export interface BlockTemplateAvailability {
  /** Required field ids whose sample value is empty (blocks all cards). */
  requiredMissing: string[];
  frontFilled: boolean;
  backFilled: boolean;
  /** Mirrors core/cardgen customCards for a blocks template. */
  generatesCard: boolean;
}

function uniqueTemplateName(definition: NoteTypeDefinition, base: string): string {
  const names = new Set(definition.templates.map((template) => template.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function findTemplate(definition: NoteTypeDefinition, templateId: string): NoteTypeTemplate {
  const template = definition.templates.find((candidate) => candidate.id === templateId);
  if (!template) throw new Error(`Unknown template "${templateId}"`);
  return template;
}

function requireBlocksTemplate(
  definition: NoteTypeDefinition,
  templateId: string
): NoteTypeTemplateBlocks {
  const template = findTemplate(definition, templateId);
  if (template.mode !== 'blocks') {
    throw new Error(`Template "${templateId}" is not a blocks template`);
  }
  return template;
}

function replaceTemplate(
  definition: NoteTypeDefinition,
  templateId: string,
  update: (template: NoteTypeTemplate) => NoteTypeTemplate
): NoteTypeDefinition {
  const templates = definition.templates.map((template) =>
    template.id === templateId ? update(template) : template
  );
  return { ...definition, templates };
}

function initialBlocks(definition: NoteTypeDefinition): {
  front: NoteTypeBlock[];
  back: NoteTypeBlock[];
} {
  const fields = definition.fields;
  const sortField =
    fields.find((field) => field.id === definition.sort_field_id) ?? fields[0] ?? null;
  const frontField = sortField;
  const backField = fields.find((field) => field.id !== frontField?.id) ?? sortField;
  return {
    front: frontField ? [{ field_id: frontField.id, style: 'body' }] : [],
    back: backField ? [{ field_id: backField.id, style: 'body' }] : []
  };
}

/** Appends a new blocks template with valid starter blocks and a UUIDv7 id. */
export function addBlockTemplate(
  definition: NoteTypeDefinition,
  now = Date.now()
): TemplateMutationResult {
  const blocks = initialBlocks(definition);
  const template: NoteTypeTemplateBlocks = {
    id: uuidv7(now),
    name: uniqueTemplateName(definition, '새 방향'),
    mode: 'blocks',
    front: blocks.front,
    back: blocks.back
  };
  return {
    definition: { ...definition, templates: [...definition.templates, template] },
    templateId: template.id
  };
}

/** Duplicates any template after its source with a new UUIDv7 id and deep-cloned blocks. */
export function duplicateTemplate(
  definition: NoteTypeDefinition,
  templateId: string,
  now = Date.now()
): TemplateMutationResult {
  const index = definition.templates.findIndex((template) => template.id === templateId);
  if (index < 0) throw new Error(`Unknown template "${templateId}"`);
  const source = definition.templates[index]!;
  const name = uniqueTemplateName(definition, `${source.name} 복사`);
  const id = uuidv7(now);
  const copy: NoteTypeTemplate =
    source.mode === 'blocks'
      ? {
          id,
          name,
          mode: 'blocks',
          front: source.front.map((block) => ({ ...block })),
          back: source.back.map((block) => ({ ...block }))
        }
      : {
          id,
          name,
          mode: 'html',
          front_html: source.front_html,
          back_html: source.back_html
        };

  const templates = [...definition.templates];
  templates.splice(index + 1, 0, copy);
  return { definition: { ...definition, templates }, templateId: id };
}

/**
 * Deletes one template. The last template cannot be deleted (D 1절: 최소 하나).
 * Returns the neighbour that should stay selected; the removed id is never reused.
 */
export function deleteTemplate(
  definition: NoteTypeDefinition,
  templateId: string
): TemplateMutationResult {
  const index = definition.templates.findIndex((template) => template.id === templateId);
  if (index < 0) throw new Error(`Unknown template "${templateId}"`);
  if (definition.templates.length <= 1) {
    throw new Error('at least one template is required');
  }
  const remaining = definition.templates.filter((template) => template.id !== templateId);
  const next = definition.templates[index + 1] ?? definition.templates[index - 1]!;
  return {
    definition: { ...definition, templates: remaining },
    templateId: next.id
  };
}

/** Moves a template up (-1) or down (+1); out-of-range moves are no-ops. */
export function moveTemplate(
  definition: NoteTypeDefinition,
  templateId: string,
  delta: -1 | 1
): TemplateMutationResult {
  const index = definition.templates.findIndex((template) => template.id === templateId);
  if (index < 0) throw new Error(`Unknown template "${templateId}"`);
  const target = index + delta;
  if (target < 0 || target >= definition.templates.length) {
    return { definition, templateId };
  }
  const templates = [...definition.templates];
  const [moved] = templates.splice(index, 1);
  templates.splice(target, 0, moved!);
  return { definition: { ...definition, templates }, templateId };
}

export function renameTemplate(
  definition: NoteTypeDefinition,
  templateId: string,
  name: string
): TemplateMutationResult {
  findTemplate(definition, templateId);
  return {
    definition: replaceTemplate(definition, templateId, (template) => ({ ...template, name })),
    templateId
  };
}

function blockFieldIds(blocks: readonly NoteTypeBlock[]): Set<string> {
  return new Set(blocks.map((block) => block.field_id));
}

function assertFieldExists(definition: NoteTypeDefinition, fieldId: string): void {
  if (!definition.fields.some((field) => field.id === fieldId)) {
    throw new Error(`Unknown field "${fieldId}"`);
  }
}

function assertBlockStyle(style: BlockStyle): void {
  if (!BLOCK_STYLES.some((option) => option.id === style)) {
    throw new Error(`Unknown block style "${String(style)}"`);
  }
}

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return length;
  return Math.max(0, Math.min(length, Math.trunc(index)));
}

/**
 * Adds a field block to one face. Repeating the same field on the same face
 * is rejected (D 1절 같은 면 중복 금지); the same field may appear on both faces.
 */
export function addBlock(
  definition: NoteTypeDefinition,
  templateId: string,
  face: TemplateFace,
  fieldId: string,
  options: AddBlockOptions = {}
): NoteTypeDefinition {
  const template = requireBlocksTemplate(definition, templateId);
  assertFieldExists(definition, fieldId);
  const style = options.style ?? 'body';
  assertBlockStyle(style);
  const blocks = template[face];
  if (blockFieldIds(blocks).has(fieldId)) {
    throw new Error(`Field "${fieldId}" is already on the ${face} face`);
  }
  const next = [...blocks];
  const index = clampIndex(options.index ?? next.length, next.length);
  next.splice(index, 0, { field_id: fieldId, style });
  return replaceTemplate(definition, templateId, (current) =>
    current.mode === 'blocks' ? { ...current, [face]: next } : current
  );
}

/** Removes a field block from one face; a missing block leaves the definition unchanged. */
export function removeBlock(
  definition: NoteTypeDefinition,
  templateId: string,
  face: TemplateFace,
  fieldId: string
): NoteTypeDefinition {
  const template = requireBlocksTemplate(definition, templateId);
  if (!template[face].some((block) => block.field_id === fieldId)) return definition;
  const next = template[face].filter((block) => block.field_id !== fieldId);
  return replaceTemplate(definition, templateId, (current) =>
    current.mode === 'blocks' ? { ...current, [face]: next } : current
  );
}

/** Changes a block's text style (title/body/secondary). */
export function setBlockStyle(
  definition: NoteTypeDefinition,
  templateId: string,
  face: TemplateFace,
  fieldId: string,
  style: BlockStyle
): NoteTypeDefinition {
  const template = requireBlocksTemplate(definition, templateId);
  assertBlockStyle(style);
  if (!template[face].some((block) => block.field_id === fieldId)) {
    throw new Error(`Field "${fieldId}" is not on the ${face} face`);
  }
  const next = template[face].map((block) =>
    block.field_id === fieldId ? { ...block, style } : block
  );
  return replaceTemplate(definition, templateId, (current) =>
    current.mode === 'blocks' ? { ...current, [face]: next } : current
  );
}

/**
 * Moves a block within a face or across faces.
 *
 * `toIndex` is the insertion index in the target face **after** the source
 * block has been removed (so reordering uses the same rule on both faces).
 * If the target face already contains the same field, the move is rejected.
 */
export function moveBlock(
  definition: NoteTypeDefinition,
  templateId: string,
  fromFace: TemplateFace,
  fieldId: string,
  toFace: TemplateFace,
  toIndex: number
): NoteTypeDefinition {
  const template = requireBlocksTemplate(definition, templateId);
  const source = template[fromFace];
  const sourceIndex = source.findIndex((block) => block.field_id === fieldId);
  if (sourceIndex < 0) throw new Error(`Field "${fieldId}" is not on the ${fromFace} face`);

  const moved = source[sourceIndex]!;
  const sourceWithout = source.filter((_, index) => index !== sourceIndex);

  if (fromFace === toFace) {
    const next = [...sourceWithout];
    const index = clampIndex(toIndex, next.length);
    next.splice(index, 0, moved);
    return replaceTemplate(definition, templateId, (current) =>
      current.mode === 'blocks' ? { ...current, [fromFace]: next } : current
    );
  }

  const target = template[toFace];
  if (target.some((block) => block.field_id === fieldId)) {
    throw new Error(`Field "${fieldId}" is already on the ${toFace} face`);
  }
  const nextTarget = [...target];
  const index = clampIndex(toIndex, nextTarget.length);
  nextTarget.splice(index, 0, moved);
  return replaceTemplate(definition, templateId, (current) =>
    current.mode === 'blocks'
      ? { ...current, [fromFace]: sourceWithout, [toFace]: nextTarget }
      : current
  );
}

/** Keyboard-friendly one-step block reordering within a face. */
export function moveBlockByStep(
  definition: NoteTypeDefinition,
  templateId: string,
  face: TemplateFace,
  fieldId: string,
  delta: -1 | 1
): NoteTypeDefinition {
  const template = requireBlocksTemplate(definition, templateId);
  const index = template[face].findIndex((block) => block.field_id === fieldId);
  if (index < 0) throw new Error(`Field "${fieldId}" is not on the ${face} face`);
  const target = index + delta;
  if (target < 0 || target >= template[face].length) return definition;
  return moveBlock(definition, templateId, face, fieldId, face, target);
}

/** Default example values for preview; image/audio fields start empty. */
export function defaultSampleValues(definition: NoteTypeDefinition): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of definition.fields) {
    values[field.id] = field.kind === 'markdown' ? `${field.name} 예시` : '';
  }
  return values;
}

export function fieldName(definition: NoteTypeDefinition, fieldId: string): string {
  return definition.fields.find((field) => field.id === fieldId)?.name ?? fieldId;
}

/** Renders one template with sample values through the shared core renderer. */
export function renderTemplatePreview(
  definition: NoteTypeDefinition,
  templateId: string,
  values: Record<string, string | undefined>
): RenderFacesResult {
  return renderFaces({
    noteType: '__dims_template_preview__',
    definition,
    templateId,
    fields: values
  });
}

/**
 * Which blocks-template fields are empty on each face, and whether this
 * template would create a card for the given values. Mirrors
 * core/cardgen `customCards` (required fields checked first; both faces need
 * at least one non-empty block). H 9절 13: an empty optional field only drops
 * templates with no remaining filled block on one face.
 */
export function blockTemplateAvailability(
  definition: NoteTypeDefinition,
  templateId: string,
  values: Record<string, string | undefined>
): BlockTemplateAvailability {
  const template = requireBlocksTemplate(definition, templateId);
  const requiredMissing = definition.fields
    .filter((field) => field.required && !hasFieldValue(values[field.id]))
    .map((field) => field.id);
  const frontFilled = template.front.some((block) => hasFieldValue(values[block.field_id]));
  const backFilled = template.back.some((block) => hasFieldValue(values[block.field_id]));
  return {
    requiredMissing,
    frontFilled,
    backFilled,
    generatesCard: requiredMissing.length === 0 && frontFilled && backFilled
  };
}

/** Exposed for tests/consumers that need the raw template shape. */
export type BlockTemplateEditorDefinition = NoteTypeDefinition;
export type BlockTemplateEditorField = NoteTypeField;
export type BlockTemplateEditorHtml = NoteTypeTemplateHtml;
