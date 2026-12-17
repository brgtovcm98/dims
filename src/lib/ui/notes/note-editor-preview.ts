/** P05 note editor preview helpers (H P05, D 4절). Pure card labels and rendering. */
import type { CardRow } from '../../client/db/tables.js';
import type { ComputedCard } from '../../core/cardgen/index.js';
import { isBuiltinNoteTypeId } from '../../core/notetype/builtins.js';
import { renderFaces } from '../../core/render/index.js';
import type { BuiltinNoteTypeId, RenderMode } from '../../core/render/types.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { formatDue } from './model.js';

export interface PreviewCard {
  key: string;
  label: string;
  direction: string;
  front: string;
  back: string;
  mode: RenderMode;
  css: string;
}

export interface PreviewCardInput {
  computed: readonly ComputedCard[];
  typeId: string;
  definition: NoteTypeDefinition;
  fields: Record<string, string>;
  deckLabel: string;
  tags: readonly string[];
}

export function cardLabel(
  input: { cardOrd: number; templateId: string | null },
  typeId: string,
  def: NoteTypeDefinition
): string {
  if (typeId === 'reversed') {
    return input.cardOrd === 1 ? '뒤 → 앞' : '앞 → 뒤';
  }
  if (typeId === 'cloze') return `빈칸 ${input.cardOrd}`;
  if (typeId === 'type') return '입력형';
  if (input.templateId) {
    const template = def.templates.find((row) => row.id === input.templateId);
    return template?.name ?? input.templateId;
  }
  return `카드 ${input.cardOrd + 1}`;
}

export function cardDirection(
  input: { cardOrd: number; templateId: string | null },
  typeId: string,
  def: NoteTypeDefinition
): string {
  if (typeId === 'reversed') {
    return input.cardOrd === 1 ? '뒷면 → 앞면' : '앞면 → 뒷면';
  }
  if (typeId === 'cloze') return `빈칸 c${input.cardOrd}`;
  if (typeId === 'basic' || typeId === 'type') return '앞면 → 뒷면';
  if (input.templateId) {
    const template = def.templates.find((row) => row.id === input.templateId);
    return template?.name ?? input.templateId;
  }
  return `카드 ${input.cardOrd + 1}`;
}

export function buildPreviewCards(input: PreviewCardInput): PreviewCard[] {
  const builtin = isBuiltinNoteTypeId(input.typeId);
  const next: PreviewCard[] = [];
  for (const card of input.computed) {
    const renderInput = builtin
      ? {
          noteType: input.typeId as BuiltinNoteTypeId,
          cardOrd: card.cardOrd,
          fields: input.fields,
          deckName: input.deckLabel,
          tags: input.tags
        }
      : {
          noteType: input.typeId,
          definition: input.definition,
          templateId: card.templateId ?? '',
          fields: input.fields,
          deckName: input.deckLabel,
          tags: input.tags
        };
    // CardView sanitizes and isolates both modes (D 4절, J 7절), so the
    // preview renders exactly like the study screen — Shadow DOM and type
    // CSS included.
    const rendered = renderFaces(renderInput);
    next.push({
      key: card.id,
      label: cardLabel(card, input.typeId, input.definition),
      direction: cardDirection(card, input.typeId, input.definition),
      front: rendered.front,
      back: rendered.back,
      mode: rendered.mode,
      // Type CSS applies to custom types only (StudyScreen does the same).
      css: builtin ? '' : input.definition.css
    });
  }
  return next;
}

export function cardSummary(cards: readonly CardRow[], timezone: string, now: number): string {
  if (cards.length === 0) return '예정 없음';
  const finite = cards
    .map((card) => card.due_at)
    .filter((value): value is number => Number.isFinite(value));
  if (finite.length === 0) return '예정 없음';
  const text = formatDue(Math.min(...finite), now, timezone);
  if (text === '지금') return '오늘 복습 예정';
  if (text === '—') return '예정 없음';
  return `다음 복습 ${text}`;
}

export function cardSummaryDot(cards: readonly CardRow[]): 'none' | 'learning' | 'review' | 'new' {
  if (cards.length === 0) return 'none';
  if (cards.some((card) => card.state === 1 || card.state === 3)) return 'learning';
  if (cards.some((card) => card.state === 2)) return 'review';
  return 'new';
}
