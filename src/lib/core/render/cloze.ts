/** Cloze replacement (docs/D 2절). */
import type { RenderWarning } from './types.js';

interface ClozeToken {
  number: number;
  answer: string;
  hint: string | null;
  /** Index of the opening `{{`. */
  start: number;
  /** Index just after the closing `}}`. */
  end: number;
}

export interface ClozeScan {
  tokens: ClozeToken[];
  /** `{{cN::…}}` appears inside another cloze answer or hint. */
  nested: boolean;
}

const OPEN = '{{c';

/**
 * Scans `{{cN::answer}}` / `{{cN::answer::hint}}` tokens. Cloze answers may not
 * nest; a nested opener is reported instead of rendered (docs/D 2절).
 */
export function scanCloze(text: string): ClozeScan {
  const tokens: ClozeToken[] = [];
  let nested = false;
  let index = 0;

  while (index < text.length) {
    const open = text.indexOf(OPEN, index);
    if (open < 0) break;

    let cursor = open + OPEN.length;
    const digitsStart = cursor;
    while (cursor < text.length && text[cursor] >= '0' && text[cursor] <= '9') {
      cursor += 1;
    }
    if (cursor === digitsStart) {
      index = open + OPEN.length;
      continue;
    }

    if (text.slice(cursor, cursor + 2) !== '::') {
      index = open + OPEN.length;
      continue;
    }

    const close = text.indexOf('}}', cursor + 2);
    if (close < 0) break;

    const number = Number(text.slice(digitsStart, cursor));
    const content = text.slice(cursor + 2, close);
    const separator = content.indexOf('::');
    const answer = separator < 0 ? content : content.slice(0, separator);
    const hint = separator < 0 ? null : content.slice(separator + 2);

    if (answer.includes(OPEN) || (hint !== null && hint.includes(OPEN))) {
      nested = true;
    }

    tokens.push({ number, answer, hint, start: open, end: close + 2 });
    index = close + 2;
  }

  return { tokens, nested };
}

/** `true` when a cloze appears inside another cloze (editor save warning). */
export function hasNestedCloze(text: string): boolean {
  return scanCloze(text).nested;
}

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
