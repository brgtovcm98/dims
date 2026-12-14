/**
 * Stage 3 sanitization (docs/D 4절 3단계).
 *
 * `core` stays free of Node APIs; DOMPurify receives the window explicitly so
 * Vitest (jsdom) and M3 `CardView` (globalThis.window) share one rule set.
 */
import createDOMPurify, { type Config, type DOMPurify, type WindowLike } from 'dompurify';
import { isMediaPath } from './media.js';

export type SanitizeMode = 'blocks' | 'html';

const BASE_TAGS = [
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
];

const HTML_EXTRA_TAGS = [
  'div',
  'section',
  'header',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'small',
  'sup',
  'sub',
  'mark',
  'ruby',
  'rt',
  'rp',
  'details',
  'summary'
];

const BASE_ATTRS = ['alt', 'class', 'controls', 'href', 'src', 'title'];
const HTML_EXTRA_ATTRS = ['dir', 'lang'];

const FORBID_TAGS = [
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
];

const FORBID_ATTR = ['style'];

const instances = new WeakMap<object, Partial<Record<SanitizeMode, DOMPurify>>>();

export function sanitizeHtml(html: string, mode: SanitizeMode, windowLike?: WindowLike): string {
  const purify = getInstance(mode, windowLike);
  const config: Config = {
    ALLOWED_TAGS: mode === 'html' ? [...BASE_TAGS, ...HTML_EXTRA_TAGS] : BASE_TAGS,
    ALLOWED_ATTR: mode === 'html' ? [...BASE_ATTRS, ...HTML_EXTRA_ATTRS] : BASE_ATTRS,
    ALLOW_ARIA_ATTR: true,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS,
    FORBID_ATTR,
    KEEP_CONTENT: true
  };

  return String(purify.sanitize(html, config));
}

function getInstance(mode: SanitizeMode, windowLike?: WindowLike): DOMPurify {
  const win = windowLike ?? (globalThis as { window?: WindowLike }).window;
  if (!win) {
    throw new Error('sanitizeHtml requires a DOM window (browser or jsdom in tests)');
  }

  let byMode = instances.get(win);
  if (!byMode) {
    byMode = {};
    instances.set(win, byMode);
  }

  const existing = byMode[mode];
  if (existing) return existing;

  const purify = createDOMPurify(win);
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof win.Element)) return;

    const tag = node.tagName.toLowerCase();
    const src = node.getAttribute('src');
    if (src !== null) {
      const mediaAllowed = (tag === 'img' || tag === 'audio') && isMediaPath(src);
      if (!mediaAllowed) node.removeAttribute('src');
    }
    if (tag !== 'img' && tag !== 'audio' && node.hasAttribute('src')) {
      node.removeAttribute('src');
    }
    if (tag !== 'a' && node.hasAttribute('href')) {
      node.removeAttribute('href');
    }

    if (mode === 'blocks') {
      const allowedCloze = tag === 'span' && node.getAttribute('class') === 'cloze';
      if (!allowedCloze) node.removeAttribute('class');
    }
  });

  byMode[mode] = purify;
  return purify;
}
