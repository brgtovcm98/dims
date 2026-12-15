/** Shared row/definition types (A 3절, B 3절). */

export const NOTE_STATUSES = ['active', 'draft', 'pending_delete'] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];

export const NOTE_SOURCES = ['ui', 'import', 'mcp'] as const;
export type NoteSource = (typeof NOTE_SOURCES)[number];

export interface SyncColumns {
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string | null;
  serverSeq: number;
}

export interface NoteTypeVersionOnlyColumns {
  createdAt: number;
  deviceId: string | null;
  serverSeq: number;
}

export type FieldKind = 'markdown' | 'image' | 'audio';
export type BlockStyle = 'title' | 'body' | 'secondary';
export type TemplateMode = 'blocks' | 'html';

export interface NoteTypeField {
  id: string;
  name: string;
  kind: FieldKind;
  required: boolean;
}

export interface NoteTypeBlock {
  field_id: string;
  style: BlockStyle;
}

export interface NoteTypeTemplateBlocks {
  id: string;
  name: string;
  mode: 'blocks';
  front: NoteTypeBlock[];
  back: NoteTypeBlock[];
}

export interface NoteTypeTemplateHtml {
  id: string;
  name: string;
  mode: 'html';
  front_html: string;
  back_html: string;
}

export type NoteTypeTemplate = NoteTypeTemplateBlocks | NoteTypeTemplateHtml;

export interface NoteTypeDefinition {
  fields: NoteTypeField[];
  sort_field_id: string;
  templates: NoteTypeTemplate[];
  css: string;
}
