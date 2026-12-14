/** Cloze replacement (docs/D 2절). Token rules live in `core/text` (I 3절). */
import { scanCloze } from '../text/cloze.js';
import type { RenderWarning } from './types.js';

export interface ClozeRenderResult {
  front: string;
  back: string;
  warnings: RenderWarning[];
  numbers: number[];
}

/**
 * Card `N` hides every `cN` on the front (`[...]` or `[hint]`) and highlights
 * it on the back. Other numbers are shown as plain answers on both sides.
 */
export function renderClozeFace(text: string, cardOrd: number): ClozeRenderResult {
  const { tokens, nested } = scanCloze(text);
  const warnings: RenderWarning[] = [];

  let front = '';
  let back = '';
  let index = 0;

  for (const token of tokens) {
    front += text.slice(index, token.start);
    back += text.slice(index, token.start);

    if (token.number === cardOrd) {
      front += token.hint === null ? '[...]' : `[${token.hint}]`;
      back += `<span class="cloze">${token.answer}</span>`;
    } else {
      front += token.answer;
      back += token.answer;
    }

    index = token.end;
  }

  front += text.slice(index);
  back += text.slice(index);

  const numbers = [...new Set(tokens.map((token) => token.number))].sort((a, b) => a - b);
  if (nested) {
    warnings.push({
      code: 'nested-cloze',
      message: 'Nested clozes are not supported; check the {{cN::…}} placement.'
    });
  }
  if (!numbers.includes(cardOrd)) {
    warnings.push({
      code: 'missing-cloze-number',
      message: `No c${cardOrd} cloze exists in this text.`
    });
  }

  return { front, back, warnings, numbers };
}
