/**
 * Shared HTML sanitization allow-list (docs/D 4절 3단계).
 *
 * `sanitize.ts` passes these lists to DOMPurify and `core/notetype/validate.ts`
 * computes editor warnings against the exact same rules.
 */
export type SanitizeMode = 'blocks' | 'html';

export const SANITIZE_BASE_TAGS = [
  'a',
  'audio',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'del',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'ins',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strong',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul'
] as const;

export const SANITIZE_HTML_EXTRA_TAGS = [
  'div',
  'section',
  'header',
  'footer',
  'small',
  'sup',
  'sub',
  'mark',
  'ruby',
  'rt',
  'rp',
  'details',
  'summary'
] as const;

export const SANITIZE_BASE_ATTRS = ['alt', 'class', 'controls', 'href', 'src', 'title'] as const;
export const SANITIZE_HTML_EXTRA_ATTRS = ['dir', 'lang'] as const;

export const SANITIZE_FORBID_TAGS = [
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'style',
  'link',
  'meta',
  'input',
  'button',
  'textarea',
  'select'
] as const;

export const SANITIZE_FORBID_ATTR = ['style'] as const;

const BASE_TAG_SET = new Set<string>(SANITIZE_BASE_TAGS);
const HTML_TAG_SET = new Set<string>([...SANITIZE_BASE_TAGS, ...SANITIZE_HTML_EXTRA_TAGS]);
const BASE_ATTR_SET = new Set<string>(SANITIZE_BASE_ATTRS);
const HTML_ATTR_SET = new Set<string>([...SANITIZE_BASE_ATTRS, ...SANITIZE_HTML_EXTRA_ATTRS]);

export function allowedTagsFor(mode: SanitizeMode): readonly string[] {
  return mode === 'html'
    ? [...SANITIZE_BASE_TAGS, ...SANITIZE_HTML_EXTRA_TAGS]
    : [...SANITIZE_BASE_TAGS];
}

export function allowedAttrsFor(mode: SanitizeMode): readonly string[] {
  return mode === 'html'
    ? [...SANITIZE_BASE_ATTRS, ...SANITIZE_HTML_EXTRA_ATTRS]
    : [...SANITIZE_BASE_ATTRS];
}

export function isAllowedSanitizeTag(tag: string, mode: SanitizeMode = 'html'): boolean {
  return (mode === 'html' ? HTML_TAG_SET : BASE_TAG_SET).has(tag.toLowerCase());
}

export function isAllowedSanitizeAttr(name: string, mode: SanitizeMode = 'html'): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith('aria-')) return true;
  return (mode === 'html' ? HTML_ATTR_SET : BASE_ATTR_SET).has(lower);
}
