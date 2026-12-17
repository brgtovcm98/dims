/** P09 new note type first-card preview (H P09, J 8절). Pure render helper. */
import { renderFaces } from '../../core/render/index.js';
import type { RenderMode } from '../../core/render/types.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

export interface FirstCardPreview {
  front: string;
  back: string;
  mode: RenderMode;
  css: string;
}

export function buildFirstCardPreview(
  draft: NoteTypeDefinition | null,
  isNew: boolean
): FirstCardPreview | null {
  if (!isNew || !draft) return null;
  const template = draft.templates[0];
  if (!template) return null;
  try {
    const fields: Record<string, string> = {};
    for (const field of draft.fields) {
      fields[field.id] =
        field.kind === 'markdown'
          ? field.name || '예시'
          : `/media/${(field.kind === 'image' ? 'a' : 'b').repeat(64)}`;
    }
    const rendered = renderFaces({
      noteType: 'custom',
      templateId: template.id,
      fields,
      definition: draft,
      deckName: '',
      tags: []
    });
    return {
      front: rendered.front,
      back: rendered.back,
      mode: rendered.mode,
      css: draft.css ?? ''
    };
  } catch {
    return null;
  }
}
