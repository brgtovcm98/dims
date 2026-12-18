/**
 * User CSS sanitization for HTML templates (docs/D 4절 5단계).
 *
 * Removes rules that can import resources, execute legacy script, or point at
 * anything other than `/media/<sha256>`, removes malformed rules/declarations
 * with unbalanced quotes, brackets, braces or comments, and removes anything
 * that could undo the shadow host containment (`:host*`/`::slotted` selectors,
 * containment / overflow declarations, and `@layer`). Returns only the
 * sanitized user CSS; `HOST_CONTAINMENT_CSS` is applied by `CardView` as a
 * separate stylesheet so user CSS parsing cannot consume it.
 */
import { isMediaPath } from './media.js';

export const HOST_CONTAINMENT_CSS = `:host {
  contain: layout paint !important;
  overflow: hidden !important;
}`;

export type CssSanitizeFindingCode =
  | 'sanitize_css_directive'
  | 'sanitize_css_selector'
  | 'sanitize_css_property'
  | 'sanitize_css_url'
  | 'sanitize_css_syntax';

export interface CssSanitizeFinding {
  code: CssSanitizeFindingCode;
  message: string;
  /** Offset in the original CSS string (comment-preserving line numbers). */
  offset: number;
}

export interface CssSanitizeResult {
  css: string;
  findings: CssSanitizeFinding[];
}

const FORBIDDEN_AT_RULES: ReadonlyMap<string, string> = new Map([
  ['@import', '@import 규칙은 제거됩니다'],
  ['@namespace', '@namespace 규칙은 제거됩니다'],
  ['@font-face', '@font-face 규칙은 제거됩니다'],
  ['@charset', '@charset 규칙은 제거됩니다'],
  ['@layer', '@layer 규칙은 제거됩니다']
]);

const STRUCTURAL_AT_RULES = new Set([
  '@media',
  '@supports',
  '@container',
  '@scope',
  '@starting-style'
]);

const FORBIDDEN_TEXT_PATTERNS: ReadonlyArray<{ pattern: RegExp; message: string }> = [
  { pattern: /@import\b/gi, message: '@import 규칙은 제거됩니다' },
  { pattern: /@namespace\b/gi, message: '@namespace 규칙은 제거됩니다' },
  { pattern: /@font-face\b/gi, message: '@font-face 규칙은 제거됩니다' },
  { pattern: /@layer\b/gi, message: '@layer 규칙은 제거됩니다' },
  { pattern: /expression\s*\(/gi, message: 'expression()은 제거됩니다' },
  {
    pattern: /(?:^|[;{\s])behavior\s*:/gi,
    message: 'behavior 속성은 제거됩니다'
  },
  { pattern: /-moz-binding\s*:/gi, message: '-moz-binding 속성은 제거됩니다' },
  { pattern: /javascript\s*:/gi, message: 'javascript: URL은 제거됩니다' }
];

const URL_PATTERN = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;

const RESOURCE_FUNCTION_NAMES = new Set(['image-set', 'image', 'cross-fade', 'src']);

const FUNCTION_CALL_PATTERN = /([A-Za-z-][A-Za-z0-9-]*(?:[ \t\r\n\f]{2,}[A-Za-z0-9-]+)*)\s*\(/g;

const FORBIDDEN_SELECTOR = /(?::host(?:-context)?|::slotted)(?![-\w])/i;

export function sanitizeCss(css: string | undefined): string {
  return sanitizeCssWithFindings(css).css;
}

export function sanitizeCssWithFindings(css: string | undefined): CssSanitizeResult {
  const masked = maskCssCommentsWithDetails(css ?? '');
  const { css: rules, findings: ruleFindings } = sanitizeRuleList(
    masked.css,
    0,
    masked.css.length,
    0
  );
  const findings = [...ruleFindings];
  if (masked.unterminatedCommentOffset !== null) {
    findings.push({
      code: 'sanitize_css_syntax',
      message: '닫히지 않은 주석은 제거됩니다',
      offset: masked.unterminatedCommentOffset
    });
  }
  findings.sort((left, right) => left.offset - right.offset);
  return { css: rules.trim(), findings };
}

function maskCssCommentsWithDetails(css: string): {
  css: string;
  unterminatedCommentOffset: number | null;
} {
  let output = '';
  let index = 0;
  let quote: string | null = null;
  let unterminatedCommentOffset: number | null = null;

  while (index < css.length) {
    const char = css[index]!;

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
      if (end < 0 && unterminatedCommentOffset === null) {
        unterminatedCommentOffset = index;
      }
      const stop = end < 0 ? css.length : end + 2;
      for (let cursor = index; cursor < stop; cursor += 1) {
        const commentChar = css[cursor]!;
        output += commentChar === '\n' || commentChar === '\r' ? commentChar : ' ';
      }
      index = stop;
      continue;
    }

    output += char;
    index += 1;
  }

  return { css: output, unterminatedCommentOffset };
}

/**
 * Replaces CSS comments with spaces while preserving newlines and length, so
 * warning offsets and line numbers stay aligned with the original input.
 */
export function maskCssComments(css: string): string {
  return maskCssCommentsWithDetails(css).css;
}

/**
 * Returns the offset of the first unbalanced quote or bracket, relative to the
 * original input, or null when the fragment is syntactically balanced.
 */
function findSyntaxErrorOffset(text: string, baseOffset: number): number | null {
  const stack: Array<{ char: string; index: number }> = [];
  let quote: string | null = null;
  let quoteStart = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      quoteStart = index;
      continue;
    }
    if (char === '(' || char === '[' || char === '{') {
      stack.push({ char, index });
      continue;
    }
    if (char === ')' || char === ']' || char === '}') {
      const open = char === ')' ? '(' : char === ']' ? '[' : '{';
      const last = stack[stack.length - 1];
      if (!last || last.char !== open) return baseOffset + index;
      stack.pop();
    }
  }

  if (quote) return baseOffset + quoteStart;
  const unclosed = stack[stack.length - 1];
  if (unclosed) return baseOffset + unclosed.index;
  return null;
}

function syntaxFinding(offset: number, message: string): CssSanitizeFinding {
  return { code: 'sanitize_css_syntax', message, offset };
}

function decodeCssEscapesWithMap(text: string): { decoded: string; map: number[] } {
  const chars: string[] = [];
  const map: number[] = [];
  let index = 0;

  const pushDecoded = (value: string, sourceOffset: number) => {
    for (let unitIndex = 0; unitIndex < value.length; unitIndex += 1) {
      chars.push(value[unitIndex]!);
      map.push(sourceOffset);
    }
  };

  while (index < text.length) {
    const char = text[index]!;
    if (char !== '\\') {
      chars.push(char);
      map.push(index);
      index += 1;
      continue;
    }

    const escapeStart = index;
    let cursor = index + 1;
    if (cursor >= text.length) break;
    const next = text[cursor]!;
    if (next === '\r' || next === '\n' || next === '\f') {
      if (next === '\r' && text[cursor + 1] === '\n') cursor += 2;
      else cursor += 1;
      index = cursor;
      continue;
    }

    let hex = '';
    while (cursor < text.length && hex.length < 6 && /[0-9a-fA-F]/.test(text[cursor]!)) {
      hex += text[cursor];
      cursor += 1;
    }
    if (hex.length > 0) {
      if (cursor < text.length && /[ \t\r\n\f]/.test(text[cursor]!)) {
        if (text[cursor] === '\r' && text[cursor + 1] === '\n') cursor += 2;
        else cursor += 1;
      }
      const code = Number.parseInt(hex, 16);
      const decoded = code === 0 || code > 0x10ffff ? '\uFFFD' : String.fromCodePoint(code);
      pushDecoded(decoded, escapeStart);
      index = cursor;
      continue;
    }

    pushDecoded(next, escapeStart);
    index += 2;
  }

  return { decoded: chars.join(''), map };
}

export function decodeCssEscapes(text: string): string {
  return decodeCssEscapesWithMap(text).decoded;
}

export function isForbiddenCssSelector(prelude: string): boolean {
  return FORBIDDEN_SELECTOR.test(decodeCssEscapes(prelude));
}

export function isContainmentProperty(name: string): boolean {
  const decoded = decodeCssEscapes(name).trim().toLowerCase();
  return (
    /^contain(?:-|$)/.test(decoded) ||
    /^container(?:-|$)/.test(decoded) ||
    /^overflow(?:$|-(?:x|y|block|inline|clip-margin)$)/.test(decoded)
  );
}

function atRuleName(prelude: string): string {
  const decoded = decodeCssEscapes(prelude);
  return (decoded.match(/^@[-\w]+/) ?? [''])[0].toLowerCase();
}

function selectorFinding(prelude: string, offset: number): CssSanitizeFinding {
  const decoded = decodeCssEscapes(prelude).toLowerCase();
  const match = FORBIDDEN_SELECTOR.exec(decoded);
  const selector = match?.[0] ?? ':host';
  return {
    code: 'sanitize_css_selector',
    message: `${selector} 선택자는 제거됩니다`,
    offset
  };
}

function resourceFunctionName(normalized: string): string | null {
  const base = normalized.replace(/^-(?:webkit|moz)-/, '');
  return RESOURCE_FUNCTION_NAMES.has(base) ? normalized : null;
}

function findClosingParen(text: string, open: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let index = open + 1; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length;
}

interface DecodedStringToken {
  value: string;
  start: number;
  end: number;
}

function findCssStringIntervals(text: string): Array<[number, number]> {
  const intervals: Array<[number, number]> = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char !== '"' && char !== "'") {
      index += 1;
      continue;
    }
    const start = index;
    const quote = char;
    index += 1;
    while (index < text.length) {
      const current = text[index]!;
      if (current === '\\') {
        index += 1;
        let hex = 0;
        while (index < text.length && hex < 6 && /[0-9a-fA-F]/.test(text[index]!)) {
          index += 1;
          hex += 1;
        }
        if (hex > 0 && index < text.length && /\s/.test(text[index]!)) {
          if (text[index] === '\r' && text[index + 1] === '\n') index += 2;
          else index += 1;
        } else if (hex === 0 && index < text.length) {
          index += 1;
        }
        continue;
      }
      if (current === quote) {
        index += 1;
        break;
      }
      index += 1;
    }
    intervals.push([start, index]);
  }
  return intervals;
}

function maskDecodedStringLiterals(
  decoded: string,
  map: number[],
  intervals: Array<[number, number]>
): { masked: string; strings: DecodedStringToken[] } {
  if (intervals.length === 0) return { masked: decoded, strings: [] };
  const chars = decoded.split('');
  const strings: DecodedStringToken[] = [];
  let intervalIndex = 0;
  let token: DecodedStringToken | null = null;

  const flush = () => {
    if (token) {
      strings.push(token);
      token = null;
    }
  };

  for (let decodedIndex = 0; decodedIndex < decoded.length; decodedIndex += 1) {
    const sourceIndex = map[decodedIndex] ?? Number.MAX_SAFE_INTEGER;
    while (intervalIndex < intervals.length && intervals[intervalIndex]![1] <= sourceIndex) {
      flush();
      intervalIndex += 1;
    }
    const interval = intervals[intervalIndex];
    if (interval && interval[0] <= sourceIndex && sourceIndex < interval[1]) {
      chars[decodedIndex] = ' ';
      if (!token) {
        token = { value: decoded[decodedIndex]!, start: decodedIndex, end: decodedIndex + 1 };
      } else {
        token.value += decoded[decodedIndex]!;
        token.end = decodedIndex + 1;
      }
    } else {
      flush();
    }
  }
  flush();
  return { masked: chars.join(''), strings };
}

function stringLiteralExternalUrl(token: DecodedStringToken): boolean {
  const raw = token.value;
  const quote = raw[0];
  let inner = raw;
  if ((quote === '"' || quote === "'") && raw.length >= 2 && raw.at(-1) === quote) {
    inner = raw.slice(1, -1);
  }
  return /^(?:https?:)?\/\//i.test(inner.trim());
}

function collectFunctionFindings(
  masked: string,
  strings: DecodedStringToken[],
  originalOffset: (decodedIndex: number | undefined) => number,
  findings: CssSanitizeFinding[]
): void {
  FUNCTION_CALL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FUNCTION_CALL_PATTERN.exec(masked)) !== null) {
    const rawName = match[1] ?? '';
    const normalized = rawName.replace(/\s+/g, '').toLowerCase();
    const openParen = (match.index ?? 0) + match[0].length - 1;
    const resource = resourceFunctionName(normalized);
    if (resource) {
      findings.push({
        code: 'sanitize_css_url',
        message: `${resource}()는 제거됩니다`,
        offset: originalOffset(match.index)
      });
      FUNCTION_CALL_PATTERN.lastIndex = findClosingParen(masked, openParen) + 1;
      continue;
    }
    if (normalized === 'url') continue;

    const close = findClosingParen(masked, openParen);
    const argsStart = openParen + 1;
    const maskedArgs = masked.slice(argsStart, close);
    const hasStringUrl = strings.some(
      (token) => token.end > argsStart && token.start < close && stringLiteralExternalUrl(token)
    );
    if (maskedArgs.includes('//') || hasStringUrl) {
      findings.push({
        code: 'sanitize_css_url',
        message: `외부 URL을 사용하는 ${normalized}()는 제거됩니다`,
        offset: originalOffset(match.index)
      });
      FUNCTION_CALL_PATTERN.lastIndex = close + 1;
    }
  }
}

function collectForbiddenTextFindings(
  source: string,
  start: number,
  end: number,
  findings: CssSanitizeFinding[]
): boolean {
  const slice = source.slice(start, end);
  const intervals = findCssStringIntervals(slice);
  const { decoded, map } = decodeCssEscapesWithMap(slice);
  const { masked, strings } = maskDecodedStringLiterals(decoded, map, intervals);
  const before = findings.length;
  const originalOffset = (decodedIndex: number | undefined): number =>
    start + (map[decodedIndex ?? 0] ?? decodedIndex ?? 0);

  for (const { pattern, message } of FORBIDDEN_TEXT_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(decoded)) !== null) {
      findings.push({
        code: 'sanitize_css_directive',
        message,
        offset: originalOffset(match.index)
      });
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
  }

  URL_PATTERN.lastIndex = 0;
  let urlMatch: RegExpExecArray | null;
  while ((urlMatch = URL_PATTERN.exec(decoded)) !== null) {
    const value = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '').trim();
    if (!isMediaPath(value)) {
      findings.push({
        code: 'sanitize_css_url',
        message: 'url()은 /media/<sha256> 참조만 허용됩니다',
        offset: originalOffset(urlMatch.index)
      });
    }
  }

  collectFunctionFindings(masked, strings, originalOffset, findings);

  return findings.length > before;
}

function sanitizeRuleList(
  source: string,
  start: number,
  end: number,
  depth: number
): CssSanitizeResult {
  if (depth > 20) return { css: '', findings: [] };

  const findings: CssSanitizeFinding[] = [];
  const output: string[] = [];
  let index = start;

  while (index < end) {
    while (index < end && /\s/.test(source[index]!)) index += 1;
    if (index >= end) break;

    if (source[index] === '}') {
      findings.push(syntaxFinding(index, '짝이 맞지 않는 닫는 중괄호는 제거됩니다'));
      index += 1;
      continue;
    }

    const ruleStart = index;
    let cursor = index;
    let quote: string | null = null;

    while (cursor < end) {
      const char = source[cursor]!;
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

    if (cursor >= end) {
      if (source.slice(ruleStart, end).trim()) {
        findings.push(syntaxFinding(ruleStart, '문법이 균형 잡히지 않은 규칙은 제거됩니다'));
      }
      break;
    }
    const preludeRaw = source.slice(ruleStart, cursor);
    const prelude = preludeRaw.trim();
    const preludeOffset = ruleStart + preludeRaw.indexOf(prelude);
    const preludeError = prelude ? findSyntaxErrorOffset(prelude, preludeOffset) : null;

    if (source[cursor] === ';') {
      if (preludeError !== null) {
        findings.push(syntaxFinding(preludeError, '문법이 균형 잡히지 않은 규칙은 제거됩니다'));
        index = cursor + 1;
        continue;
      }
      if (prelude.startsWith('@')) {
        const name = atRuleName(prelude);
        const forbidden = FORBIDDEN_AT_RULES.get(name);
        if (forbidden) {
          findings.push({ code: 'sanitize_css_directive', message: forbidden, offset: ruleStart });
        } else if (isForbiddenCssSelector(prelude)) {
          findings.push(selectorFinding(prelude, ruleStart));
        }
      }
      index = cursor + 1;
      continue;
    }
    if (source[cursor] === '}') {
      index = cursor + 1;
      continue;
    }

    const close = findMatchingBrace(source, cursor, end);
    if (close < 0) {
      findings.push(syntaxFinding(ruleStart, '닫히지 않은 규칙은 제거됩니다'));
      break;
    }
    const innerStart = cursor + 1;
    const innerEnd = close;
    index = Math.min(close + 1, end);
    if (!prelude) continue;
    if (preludeError !== null) {
      findings.push(syntaxFinding(preludeError, '문법이 균형 잡히지 않은 규칙은 제거됩니다'));
      continue;
    }

    if (prelude.startsWith('@')) {
      const name = atRuleName(prelude);
      const forbidden = FORBIDDEN_AT_RULES.get(name);
      if (forbidden) {
        findings.push({ code: 'sanitize_css_directive', message: forbidden, offset: ruleStart });
        continue;
      }
      if (isForbiddenCssSelector(prelude)) {
        findings.push(selectorFinding(prelude, ruleStart));
        continue;
      }
      if (collectForbiddenTextFindings(source, ruleStart, cursor, findings)) continue;

      if (STRUCTURAL_AT_RULES.has(name)) {
        const child = sanitizeRuleList(source, innerStart, innerEnd, depth + 1);
        findings.push(...child.findings);
        if (child.css.trim()) output.push(`${prelude}{\n${child.css}}\n`);
        continue;
      }

      const innerText = source.slice(innerStart, innerEnd);
      if (innerText.includes('{') || innerText.includes('}')) {
        const child = sanitizeRuleList(source, innerStart, innerEnd, depth + 1);
        findings.push(...child.findings);
        if (child.css.trim()) output.push(`${prelude}{\n${child.css}}\n`);
      } else {
        if (collectForbiddenTextFindings(source, innerStart, innerEnd, findings)) continue;
        const declarations = sanitizeDeclarations(source, innerStart, innerEnd, findings);
        if (declarations) output.push(`${prelude}{\n${declarations}\n}\n`);
      }
      continue;
    }

    if (isForbiddenCssSelector(prelude)) {
      findings.push(selectorFinding(prelude, ruleStart));
      continue;
    }
    if (collectForbiddenTextFindings(source, ruleStart, cursor, findings)) continue;

    const innerText = source.slice(innerStart, innerEnd);
    if (innerText.includes('{') || innerText.includes('}')) {
      findings.push({
        code: 'sanitize_css_directive',
        message: '중첩 CSS 규칙은 제거됩니다',
        offset: ruleStart
      });
      continue;
    }
    if (collectForbiddenTextFindings(source, innerStart, innerEnd, findings)) continue;

    const declarations = sanitizeDeclarations(source, innerStart, innerEnd, findings);
    if (declarations) output.push(`${prelude}{\n${declarations}\n}\n`);
  }

  return { css: output.join(''), findings };
}

function sanitizeDeclarations(
  source: string,
  start: number,
  end: number,
  findings: CssSanitizeFinding[]
): string {
  const kept: string[] = [];
  let segmentStart = start;
  let index = start;
  let quote: string | null = null;

  const processSegment = (segment: string, offset: number) => {
    const trimmed = segment.trim();
    if (!trimmed) return;
    const trimStart = segment.indexOf(trimmed);
    const syntaxError = findSyntaxErrorOffset(trimmed, offset + trimStart);
    if (syntaxError !== null) {
      findings.push(syntaxFinding(syntaxError, '문법이 균형 잡히지 않은 선언은 제거됩니다'));
      return;
    }
    const colon = trimmed.indexOf(':');
    if (colon < 0) {
      kept.push(trimmed);
      return;
    }
    const rawProperty = trimmed.slice(0, colon);
    const property = rawProperty.trim();
    const leading = trimStart + trimmed.indexOf(property);
    if (isContainmentProperty(property)) {
      findings.push({
        code: 'sanitize_css_property',
        message: `"${decodeCssEscapes(property)}" 속성은 제거됩니다`,
        offset: offset + Math.max(0, leading)
      });
      return;
    }
    kept.push(trimmed);
  };

  while (index < end) {
    const char = source[index]!;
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
    if (char === ';') {
      processSegment(source.slice(segmentStart, index), segmentStart);
      segmentStart = index + 1;
      index += 1;
      continue;
    }
    index += 1;
  }
  processSegment(source.slice(segmentStart, end), segmentStart);

  return kept.map((declaration) => `${declaration};`).join('\n');
}

function findMatchingBrace(css: string, open: number, end: number): number {
  let depth = 1;
  let index = open + 1;
  let quote: string | null = null;

  while (index < end) {
    const char = css[index]!;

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

  return -1;
}
