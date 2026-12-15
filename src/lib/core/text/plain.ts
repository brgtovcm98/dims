/**
 * Value judgment and plain-text extraction (D 1절, I 3절 `core/text`).
 *
 * `hasFieldValue` decides whether a field holds content without rendering:
 * whitespace and markdown formatting alone do not count, but a valid media
 * reference does. Card generation and rendering share this judgment.
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import { stripClozeAnswers } from './cloze.js';

const MEDIA_IMAGE_REF = /!\[[^\]]*\]\(\/media\/[0-9a-f]{64}\)/;
const MEDIA_AUDIO_REF = /\[sound:[0-9a-f]{64}\]/i;
const MEDIA_HTML_REF = /<(?:img|audio)\b[^>]*\bsrc\s*=\s*["']\/media\/[0-9a-f]{64}["']/i;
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

function decodeNumericEntity(raw: string, codePoint: number): string {
  if (
    !Number.isInteger(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return raw;
  }
  return String.fromCodePoint(codePoint);
}

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (raw, _all, decimal, hex, name) => {
    if (decimal !== undefined) {
      return decodeNumericEntity(raw, Number(decimal));
    }
    if (hex !== undefined) {
      return decodeNumericEntity(raw, Number.parseInt(hex, 16));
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
  text = stripClozeAnswers(text);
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
  text = stripClozeAnswers(text);
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/```[^\n]*\n?/g, '');
  text = text.replace(/[`*_~]/g, '');
  text = text.replace(/^[ \t]{0,3}(#{1,6}\s+|>\s?|[-+*]\s+|\d+\.\s+)/gm, '');
  text = decodeHtmlEntities(text);

  return text.replace(/\s+/g, ' ').trim();
}
