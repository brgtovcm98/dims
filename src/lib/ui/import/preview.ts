/**
 * P06 preview rendering (H P06 3단계, J 8절).
 *
 * Server-provided field values are rendered through the same `core/cardgen`
 * and `core/render` pipeline as notes; `CardView` sanitizes and displays them.
 */
import { computeCards } from '#lib/core/cardgen/index.js';
import { isBuiltinNoteTypeId, type BuiltinNoteTypeId } from '#lib/core/notetype/index.js';
import { renderFaces } from '#lib/core/render/index.js';
import type { RenderMode } from '#lib/core/render/types.js';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import type { PreviewRow, PreviewRowError } from './contract.js';

export interface PreviewRenderedCard {
  key: string;
  label: string;
  front: string;
  back: string;
  mode: RenderMode;
  css: string;
}

export interface PreviewRenderedRow {
  rowNumber: number;
  action: PreviewRow['action'];
  tags: string[];
  warnings: string[];
  errors: PreviewRowError[];
  cards: PreviewRenderedCard[];
}

function cardLabel(
  typeId: string,
  definition: NoteTypeDefinition,
  card: { cardOrd: number; templateId: string | null }
): string {
  if (typeId === 'basic' || typeId === 'type') return '카드';
  if (typeId === 'reversed') {
    if (card.cardOrd === 0) return '앞 → 뒤';
    if (card.cardOrd === 1) return '뒤 → 앞';
    return `방향 ${card.cardOrd + 1}`;
  }
  if (typeId === 'cloze') return `빈칸 ${card.cardOrd}`;
  const template = definition.templates.find((candidate) => candidate.id === card.templateId);
  return template?.name ?? `템플릿 ${card.cardOrd + 1}`;
}

export async function renderPreviewRows(input: {
  rows: readonly PreviewRow[];
  typeId: string;
  versionId: string;
  definition: NoteTypeDefinition;
  deckName: string;
  commonTags: readonly string[];
}): Promise<PreviewRenderedRow[]> {
  const builtin = isBuiltinNoteTypeId(input.typeId);
  const result: PreviewRenderedRow[] = [];

  for (const row of input.rows) {
    const base = {
      rowNumber: row.row_number,
      action: row.action,
      tags: row.tags,
      warnings: row.warnings,
      errors: row.errors
    };
    if (row.action === 'error') {
      result.push({ ...base, cards: [] });
      continue;
    }

    const computed = await computeCards(
      { id: `preview-row-${row.row_number}`, notetype: input.typeId, fields: row.fields },
      { id: input.versionId, typeId: input.typeId, definition: input.definition }
    );
    const tags = [...new Set([...input.commonTags, ...row.tags])];
    const cards: PreviewRenderedCard[] = [];
    for (const card of computed) {
      const rendered = builtin
        ? renderFaces({
            noteType: input.typeId as BuiltinNoteTypeId,
            cardOrd: card.cardOrd,
            fields: row.fields,
            deckName: input.deckName,
            tags
          })
        : renderFaces({
            noteType: input.typeId,
            definition: input.definition,
            templateId: card.templateId ?? '',
            fields: row.fields,
            deckName: input.deckName,
            tags
          });
      cards.push({
        key: `${row.row_number}:${card.id}`,
        label: cardLabel(input.typeId, input.definition, card),
        front: rendered.front,
        back: rendered.back,
        mode: rendered.mode,
        css: builtin ? '' : input.definition.css
      });
    }
    result.push({ ...base, cards });
  }

  return result;
}
