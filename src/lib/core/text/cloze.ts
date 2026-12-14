/**
 * Canonical cloze token rules (D 2절, I 3절 `core/text`).
 *
 * `core/cardgen` (card `ord` detection) and `core/render` (substitution)
 * both consume this scanner so a note always renders the cards it generates.
 *
 * Rules: `{{cN::answer}}` / `{{cN::answer::hint}}`. Single braces are allowed
 * inside the answer and hint; a nested `{{c<digits>` opener does not form a
 * token — the outer text stays literal and `nested` reports it for the editor
 * save warning (D 2절).
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */

export interface ClozeToken {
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
  /** A `{{cN::…}}` opener appears inside another cloze answer or hint. */
  nested: boolean;
}

const OPEN = '{{c';
const NESTED_OPENER = /\{\{c\d/;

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

    const content = text.slice(cursor + 2, close);
    if (NESTED_OPENER.test(content)) {
      // D 2절: nested clozes are unsupported. The outer opener stays literal
      // and scanning continues so the inner token is found — card generation
      // and rendering then agree on the same card set.
      nested = true;
      index = open + 2;
      continue;
    }

    const separator = content.indexOf('::');
    const answer = separator < 0 ? content : content.slice(0, separator);
    const hint = separator < 0 ? null : content.slice(separator + 2);

    tokens.push({
      number: Number(text.slice(digitsStart, cursor)),
      answer,
      hint,
      start: open,
      end: close + 2
    });
    index = close + 2;
  }

  return { tokens, nested };
}

/** `true` when a cloze appears inside another cloze (editor save warning). */
export function hasNestedCloze(text: string): boolean {
  return scanCloze(text).nested;
}

/** Distinct `{{cN::…}}` ordinals in ascending order (B 4절). */
export function clozeOrdinals(text: string): number[] {
  const ordinals = new Set<number>();
  for (const token of scanCloze(text).tokens) {
    ordinals.add(token.number);
  }
  return [...ordinals].sort((left, right) => left - right);
}

/** Replaces every cloze token with its answer, dropping hints and syntax. */
export function stripClozeAnswers(text: string): string {
  const { tokens } = scanCloze(text);
  let result = '';
  let index = 0;
  for (const token of tokens) {
    result += text.slice(index, token.start) + token.answer;
    index = token.end;
  }
  return result + text.slice(index);
}
