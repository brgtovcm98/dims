/**
 * User CSS sanitization for HTML templates (docs/D 4절 5단계).
 *
 * Removes rules that can import resources, execute legacy script, or point at
 * anything other than `/media/<sha256>`, then appends enforced containment on
 * the shadow host so `position: fixed` cannot cover the study controls.
 */
import { isMediaPath } from './media.js';

export const HOST_CONTAINMENT_CSS = `:host {
  contain: layout paint !important;
  overflow: hidden !important;
}`;

const FORBIDDEN_AT_RULES = new Set(['@import', '@namespace', '@font-face', '@charset']);

const STRUCTURAL_AT_RULES = new Set([
  '@media',
  '@supports',
  '@container',
  '@layer',
  '@scope',
  '@starting-style'
]);

const FORBIDDEN_PATTERNS: readonly RegExp[] = [
  /@import\b/i,
  /@namespace\b/i,
  /@font-face\b/i,
  /expression\s*\(/i,
  /(?:^|[;{\s])behavior\s*:/i,
  /-moz-binding\s*:/i,
  /javascript\s*:/i
];

const URL_PATTERN = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;

export function sanitizeCss(css: string | undefined): string {
  const stripped = stripComments(css ?? '');
  const rules = sanitizeRules(stripped, 0).trim();
  return rules ? `${rules}\n${HOST_CONTAINMENT_CSS}` : HOST_CONTAINMENT_CSS;
}

function containsForbidden(text: string): boolean {
  if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(text))) return true;
  return hasDisallowedUrl(text);
}

function hasDisallowedUrl(text: string): boolean {
  URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_PATTERN.exec(text)) !== null) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!isMediaPath(value)) return true;
  }
  return false;
}

function stripComments(css: string): string {
  let output = '';
  let index = 0;
  let quote: string | null = null;

  while (index < css.length) {
    const char = css[index];

    if (quote) {
      output += char;
      if (char === '\\') {
        output += css[index + 1] ?? '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      output += char;
      index += 1;
      continue;
    }

    if (char === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2);
      index = end < 0 ? css.length : end + 2;
      continue;
    }

    output += char;
    index += 1;
  }

  return output;
}

function sanitizeRules(css: string, depth: number): string {
  if (depth > 20) return '';

  let output = '';
  let index = 0;

  while (index < css.length) {
    while (index < css.length && /\s/.test(css[index])) index += 1;
    if (index >= css.length) break;

    if (css[index] === '}') {
      index += 1;
      continue;
    }

    const start = index;
    let cursor = index;
    let quote: string | null = null;

    while (cursor < css.length) {
      const char = css[cursor];
      if (quote) {
        if (char === '\\') {
          cursor += 2;
          continue;
        }
        if (char === quote) quote = null;
        cursor += 1;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        cursor += 1;
        continue;
      }
      if (char === ';' || char === '{' || char === '}') break;
      cursor += 1;
    }

    const prelude = css.slice(start, cursor).trim();
    if (cursor >= css.length) break;

    if (css[cursor] === ';') {
      // Top-level statements (`@charset`, `@import`, …) are not kept.
      index = cursor + 1;
      continue;
    }
    if (css[cursor] === '}') {
      index = cursor + 1;
      continue;
    }

    const close = findMatchingBrace(css, cursor);
    const inner = css.slice(cursor + 1, close);
    index = close + 1;

    if (!prelude) continue;

    if (prelude.startsWith('@')) {
      const name = (prelude.match(/^@[-\w]+/) ?? [''])[0].toLowerCase();
      if (FORBIDDEN_AT_RULES.has(name)) continue;
      if (containsForbidden(prelude)) continue;

      if (STRUCTURAL_AT_RULES.has(name)) {
        const child = sanitizeRules(inner, depth + 1);
        if (child.trim()) output += `${prelude}{\n${child}}\n`;
      } else {
        if (containsForbidden(inner)) continue;
        output += `${prelude}{\n${inner.trim()}\n}\n`;
      }
      continue;
    }

    if (containsForbidden(prelude) || containsForbidden(inner)) continue;
    output += `${prelude}{\n${inner.trim()}\n}\n`;
  }

  return output;
}

function findMatchingBrace(css: string, open: number): number {
  let depth = 1;
  let index = open + 1;
  let quote: string | null = null;

  while (index < css.length) {
    const char = css[index];

    if (quote) {
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      index += 1;
      continue;
    }

    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }

  return css.length;
}
