/**
 * Stage 3 sanitization (docs/D 4절 3단계).
 *
 * `core` stays free of Node APIs; DOMPurify receives the window explicitly so
 * Vitest (jsdom) and M3 `CardView` (globalThis.window) share one rule set.
 */
import createDOMPurify, { type Config, type DOMPurify, type WindowLike } from 'dompurify';
import { isMediaPath } from './media.js';

import {
  SANITIZE_FORBID_ATTR,
  SANITIZE_FORBID_TAGS,
  allowedAttrsFor,
  allowedTagsFor,
  type SanitizeMode
} from './sanitize-rules.js';

export type { SanitizeMode } from './sanitize-rules.js';

const instances = new WeakMap<object, Partial<Record<SanitizeMode, DOMPurify>>>();

export function sanitizeHtml(html: string, mode: SanitizeMode, windowLike?: WindowLike): string {
  const purify = getInstance(mode, windowLike);
  const config: Config = {
    ALLOWED_TAGS: [...allowedTagsFor(mode)],
    ALLOWED_ATTR: [...allowedAttrsFor(mode)],
    ALLOW_ARIA_ATTR: true,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: [...SANITIZE_FORBID_TAGS],
    FORBID_ATTR: [...SANITIZE_FORBID_ATTR],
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
