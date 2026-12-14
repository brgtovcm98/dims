/**
 * Text-level helpers for card generation and `sort_text` (B 3절, D 1절).
 *
 * Card generation judges values without rendering: whitespace and markdown
 * formatting alone do not count, but a valid media reference does (D 1절).
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */

const MEDIA_IMAGE_REF = /!\[[^\]]*\]\(\/media\/[0-9a-f]{64}\)/;
const MEDIA_AUDIO_REF = /\[sound:[0-9a-f]{64}\]/i;
const MEDIA_HTML_REF = /<(?:img|audio)\b[^>]*\bsrc\s*=\s*["']\/media\/[0-9a-f]{64}["']/i;
const CLOZE = /\{\{c(\d+)::([^{}]*?)(?:::[^{}]*?)?\}\}/g;
const MARKDOWN_FORMATTING_ONLY = /[\\`*_{}[\]()#+\-.!>~|^=:]/g;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (raw, _all, decimal, hex, name) => {
    if (decimal !== undefined) {
      return String.fromCodePoint(Number(decimal));
    }
    if (hex !== undefined) {
      return String.fromCodePoint(Number.parseInt(hex, 16));
    }
    const named = NAMED_ENTITIES[String(name).toLowerCase()];
    return named ?? raw;
  });
}

export function hasValidMediaReference(value: string): boolean {
  return MEDIA_IMAGE_REF.test(value) || MEDIA_AUDIO_REF.test(value) || MEDIA_HTML_REF.test(value);
}

/**
 * True when a value contains something other than whitespace, HTML tags and
 * markdown formatting. A valid `/media/<sha256>` reference always counts, even
 * when the media is not cached on the device (D 1절).
 */
export function hasFieldValue(value: string | null | undefined): boolean {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (hasValidMediaReference(value)) {
    return true;
  }

  let text = value;
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/```[^\n]*\n?/g, '');
  text = text.replace(/<[^>]*>/g, '');
  // Invalid/external image references are judged by their remaining text.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  text = text.replace(/\[sound:[^\]]*\]/gi, '');
  text = text.replace(CLOZE, '$2');
  text = decodeHtmlEntities(text);
  text = text.replace(/[\s\u200b-\u200d\ufeff]+/g, '');
  text = text.replace(MARKDOWN_FORMATTING_ONLY, '');
  return text.length > 0;
}

/**
 * Human-readable text used for `note.sort_text` and duplicate checks.
 * Markdown markers and cloze/hint syntax are removed; cloze answers and image
 * alt text are kept.
 */
export function plainText(markdown: string): string {
  if (typeof markdown !== 'string' || markdown.length === 0) {
    return '';
  }

  let text = markdown;
  text = text.replace(/!\[([^\]]*)\]\(\/media\/[0-9a-f]{64}\)/gi, '$1');
  text = text.replace(/\[sound:[0-9a-f]{64}\]/gi, '');
  text = text.replace(CLOZE, '$2');
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/```[^\n]*\n?/g, '');
  text = text.replace(/[`*_~]/g, '');
  text = text.replace(/^[ \t]{0,3}(#{1,6}\s+|>\s?|[-+*]\s+|\d+\.\s+)/gm, '');
  text = decodeHtmlEntities(text);

  return text.replace(/\s+/g, ' ').trim();
}

/** Distinct `{{cN::...}}` ordinals in ascending order (B 4절). */
export function clozeOrdinals(text: string): number[] {
  if (typeof text !== 'string') {
    return [];
  }
  const ordinals = new Set<number>();
  for (const match of text.matchAll(CLOZE)) {
    ordinals.add(Number(match[1]));
  }
  return [...ordinals].sort((left, right) => left - right);
}
