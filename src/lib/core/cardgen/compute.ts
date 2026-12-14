/**
 * Card generation (B 4절, D 1절, I 3절 `core/cardgen`).
 *
 * Decides which cards a note should have and returns their deterministic ids.
 * `card.deck_id` is a cache of `note.deck_id`; this module never touches it.
 *
 * IDs use UUIDv5, so `computeCards` is async (Web Crypto).
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition, NoteTypeTemplate } from '../../shared/types.js';
import { cardId, customCardId } from '../ids/uuidv5.js';
import { isBuiltinNoteTypeId } from '../notetype/builtins.js';
import { analyzeTemplateFace } from '../notetype/template.js';
import { clozeOrdinals } from '../text/cloze.js';
import { hasFieldValue, plainText } from '../text/plain.js';

export interface CardGenNote {
  id: string;
  notetype?: string;
  fields: Record<string, string>;
}

export interface CardGenNoteVersion {
  id: string;
  typeId: string;
  definition: NoteTypeDefinition;
}

export interface ComputedCard {
  id: string;
  /** Null for built-in types; the immutable template id for custom types. */
  templateId: string | null;
  /** `basic`/`type`: 0, `reversed`: 0/1, `cloze`: cloze number, custom: display index. */
  cardOrd: number;
}

function textOf(note: CardGenNote, fieldId: string): string {
  const value = note.fields?.[fieldId];
  return typeof value === 'string' ? value : '';
}

function valueOf(note: CardGenNote, fieldId: string): boolean {
  return hasFieldValue(note.fields?.[fieldId]);
}

function templateFaceHasValue(
  template: NoteTypeTemplate,
  definition: NoteTypeDefinition,
  note: CardGenNote,
  face: 'front' | 'back',
  frontFilled: boolean
): boolean {
  if (template.mode === 'blocks') {
    const blocks = face === 'front' ? template.front : template.back;
    return blocks.some((block) => valueOf(note, block.field_id));
  }

  const html = face === 'front' ? template.front_html : template.back_html;
  const analysis = analyzeTemplateFace(html ?? '', definition.fields, face);
  const ownFieldFilled = analysis.fieldIds.some((fieldId) => valueOf(note, fieldId));
  if (ownFieldFilled) {
    return true;
  }
  // D 1절: the back face's {{@앞면}} follows the front face judgment.
  return face === 'back' && analysis.usesFrontReference && frontFilled;
}

async function builtinCards(note: CardGenNote, typeId: string): Promise<ComputedCard[]> {
  const cards: ComputedCard[] = [];

  switch (typeId) {
    case 'basic': {
      if (valueOf(note, 'front')) {
        cards.push({ id: await cardId(note.id, 0), templateId: null, cardOrd: 0 });
      }
      break;
    }
    case 'reversed': {
      const front = valueOf(note, 'front');
      const back = valueOf(note, 'back');
      if (front) {
        cards.push({ id: await cardId(note.id, 0), templateId: null, cardOrd: 0 });
      }
      if (back) {
        cards.push({ id: await cardId(note.id, 1), templateId: null, cardOrd: 1 });
      }
      break;
    }
    case 'cloze': {
      for (const ordinal of clozeOrdinals(textOf(note, 'text'))) {
        cards.push({ id: await cardId(note.id, ordinal), templateId: null, cardOrd: ordinal });
      }
      break;
    }
    case 'type': {
      if (valueOf(note, 'front') && valueOf(note, 'answer')) {
        cards.push({ id: await cardId(note.id, 0), templateId: null, cardOrd: 0 });
      }
      break;
    }
    default:
      break;
  }

  return cards;
}

async function customCards(
  note: CardGenNote,
  version: CardGenNoteVersion
): Promise<ComputedCard[]> {
  const definition = version.definition;

  // D 1절: required values are checked before any template creates a card.
  const missingRequired = definition.fields.some(
    (field) => field.required && !hasFieldValue(note.fields?.[field.id])
  );
  if (missingRequired) {
    return [];
  }

  const cards: ComputedCard[] = [];
  for (const [index, template] of definition.templates.entries()) {
    const frontFilled = templateFaceHasValue(template, definition, note, 'front', false);
    if (!frontFilled) {
      continue;
    }
    const backFilled = templateFaceHasValue(template, definition, note, 'back', true);
    if (!backFilled) {
      continue;
    }

    cards.push({
      id: await customCardId(note.id, template.id),
      templateId: template.id,
      cardOrd: index
    });
  }

  return cards;
}

/**
 * Cards that the note should have for the given version, ordered by `card_ord`.
 * Card rows that no longer appear here must be soft-deleted; `diffCards` does
 * that comparison.
 */
export async function computeCards(
  note: CardGenNote,
  version: CardGenNoteVersion
): Promise<ComputedCard[]> {
  const typeId = note.notetype ?? version.typeId;
  const cards = isBuiltinNoteTypeId(typeId)
    ? await builtinCards(note, typeId)
    : await customCards(note, version);

  return cards.sort((left, right) => left.cardOrd - right.cardOrd);
}

/**
 * `note.sort_text`: the text-level value of the sort field. Built-ins use
 * `front` (`cloze`: `text`), custom types use `sort_field_id` (B 3절).
 */
export function extractSortText(note: CardGenNote, version: CardGenNoteVersion): string {
  const typeId = note.notetype ?? version.typeId;
  if (isBuiltinNoteTypeId(typeId)) {
    return plainText(textOf(note, typeId === 'cloze' ? 'text' : 'front'));
  }
  return plainText(textOf(note, version.definition.sort_field_id));
}
