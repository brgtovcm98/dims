/**
 * Minimal input shapes for the render pipeline (docs/D 1~4절).
 *
 * These intentionally mirror the persisted note type definition fields
 * (`field_id`, `front_html`, `back_html`) so `core/notetype` and `core/cardgen`
 * can pass their definitions without an adapter. Only the parts the renderer
 * needs are declared here; integration happens in M1 after both sides settle.
 */

export type BuiltinNoteTypeId = 'basic' | 'reversed' | 'cloze' | 'type';

export type RenderMode = 'blocks' | 'html';

export type FieldKind = 'markdown' | 'image' | 'audio';

export type BlockStyle = 'title' | 'body' | 'secondary';

export interface RenderField {
  id: string;
  name: string;
  kind?: FieldKind;
}

export interface RenderBlock {
  field_id: string;
  style: BlockStyle;
}

export interface RenderTemplateBlocks {
  id: string;
  name?: string;
  mode: 'blocks';
  front: RenderBlock[];
  back: RenderBlock[];
}

export interface RenderTemplateHtml {
  id: string;
  name?: string;
  mode: 'html';
  front_html: string;
  back_html: string;
}

export type RenderTemplate = RenderTemplateBlocks | RenderTemplateHtml;

export interface RenderNoteTypeDefinition {
  fields: RenderField[];
  templates: RenderTemplate[];
  css?: string;
}

interface RenderInputBase {
  /** Field values keyed by field id. Built-in ids equal their names. */
  fields: Record<string, string | undefined>;
  /** Deck label for `{{@덱}}`, already joined as `그룹 / 덱` (docs/D 1절). */
  deckName?: string;
  tags?: readonly string[];
}

export interface BuiltinRenderInput extends RenderInputBase {
  noteType: BuiltinNoteTypeId;
  cardOrd: number;
}

export interface CustomRenderInput extends RenderInputBase {
  /** Any note type id other than the four built-ins. */
  noteType: string;
  definition: RenderNoteTypeDefinition;
  templateId: string;
  /** Accepted for parity with built-ins; custom faces are selected by template. */
  cardOrd?: number;
}

export type RenderInput = BuiltinRenderInput | CustomRenderInput;

export interface RenderWarning {
  code: 'nested-cloze' | 'missing-cloze-number';
  message: string;
}

export interface RenderFacesResult {
  mode: RenderMode;
  /** HTML for the face fragment (already passed through marked). */
  front: string;
  back: string;
  warnings: RenderWarning[];
}

export type CardFace = 'front' | 'back';
