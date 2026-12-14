/**
 * HTML template substitution (docs/D 1절 "치환 문법").
 *
 * Supported: `{{필드}}`, `{{#필드}}…{{/필드}}`, `{{^필드}}…{{/필드}}`,
 * `{{@앞면}}`, `{{@덱}}`, `{{@태그}}`, and the stored `{{f:<field_id>}}` form.
 * Unknown fields render as an empty string; malformed sections are left as
 * literal text because the editor blocks saving them (validation is not this
 * module's job).
 */
import { escapeHtml } from './escape.js';

export interface TemplateContext {
  fieldHtmlById: ReadonlyMap<string, string>;
  fieldIdByName: ReadonlyMap<string, string>;
  hasValueById: ReadonlyMap<string, boolean>;
  /** Already-rendered front face; empty while rendering the front itself. */
  frontHtml: string;
  deckName?: string;
  tags?: readonly string[];
}

const MAX_SECTION_DEPTH = 20;

export function renderTemplate(source: string, context: TemplateContext): string {
  return renderRange(source, 0, source.length, context, 0);
}

function renderRange(
  source: string,
  start: number,
  end: number,
  context: TemplateContext,
  depth: number
): string {
  if (depth > MAX_SECTION_DEPTH) return '';

  let output = '';
  let index = start;

  while (index < end) {
    const open = source.indexOf('{{', index);
    if (open < 0 || open >= end) {
      output += source.slice(index, end);
      break;
    }

    const close = source.indexOf('}}', open + 2);
    if (close < 0 || close >= end) {
      output += source.slice(index, end);
      break;
    }

    output += source.slice(index, open);
    const tag = source.slice(open + 2, close).trim();

    if (tag.startsWith('#') || tag.startsWith('^')) {
      const name = tag.slice(1).trim();
      const section = findSectionClose(source, close + 2, end, name);
      if (!section) {
        output += source.slice(open, close + 2);
        index = close + 2;
        continue;
      }

      const present = fieldPresent(name, context);
      const show = tag.startsWith('#') ? present : !present;
      if (show) {
        const inner = source.slice(close + 2, section.closeStart);
        output += renderRange(inner, 0, inner.length, context, depth + 1);
      }

      index = section.after;
      continue;
    }

    if (tag.startsWith('/')) {
      // Orphan closing tag: dropping it keeps the face readable.
      index = close + 2;
      continue;
    }

    output += resolveSimple(tag, context);
    index = close + 2;
  }

  return output;
}

function findSectionClose(
  source: string,
  from: number,
  end: number,
  name: string
): { closeStart: number; after: number } | null {
  let depth = 1;
  let index = from;

  while (index < end) {
    const open = source.indexOf('{{', index);
    if (open < 0 || open >= end) return null;

    const close = source.indexOf('}}', open + 2);
    if (close < 0 || close >= end) return null;

    const tag = source.slice(open + 2, close).trim();
    if (tag.startsWith('#') || tag.startsWith('^')) {
      depth += 1;
    } else if (tag.startsWith('/')) {
      depth -= 1;
      if (depth === 0) {
        const closeName = tag.slice(1).trim();
        if (closeName !== name) return null;
        return { closeStart: open, after: close + 2 };
      }
    }

    index = close + 2;
  }

  return null;
}

function fieldIdOf(name: string, context: TemplateContext): string | undefined {
  if (name.startsWith('f:')) {
    const id = name.slice(2).trim();
    return context.fieldHtmlById.has(id) ? id : undefined;
  }
  return context.fieldIdByName.get(name);
}

function fieldPresent(name: string, context: TemplateContext): boolean {
  const id = fieldIdOf(name, context);
  return id !== undefined && context.hasValueById.get(id) === true;
}

function resolveSimple(tag: string, context: TemplateContext): string {
  if (tag === '@앞면') return context.frontHtml;
  if (tag === '@덱') return escapeHtml(context.deckName ?? '');
  if (tag === '@태그') return escapeHtml((context.tags ?? []).join(' '));

  const id = fieldIdOf(tag, context);
  if (id === undefined) return '';
  return context.fieldHtmlById.get(id) ?? '';
}
