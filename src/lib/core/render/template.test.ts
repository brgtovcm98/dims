import { describe, expect, it } from 'vitest';
import { renderTemplate, type TemplateContext } from './template.js';

function context(overrides: Partial<TemplateContext> = {}): TemplateContext {
  return {
    fieldHtmlById: new Map([
      ['f-a', '<p>A</p>'],
      ['f-b', ''],
      ['f-c', '<p>C</p>']
    ]),
    fieldIdByName: new Map([
      ['A', 'f-a'],
      ['B', 'f-b'],
      ['C', 'f-c']
    ]),
    hasValueById: new Map([
      ['f-a', true],
      ['f-b', false],
      ['f-c', true]
    ]),
    frontHtml: '<p>FRONT</p>',
    deckName: 'Group & Deck',
    tags: ['one', 'two'],
    ...overrides
  };
}

describe('html template substitution', () => {
  it('substitutes fields by display name and leaves empty fields blank', () => {
    expect(renderTemplate('{{A}}|{{B}}|{{C}}', context())).toBe('<p>A</p>||<p>C</p>');
  });

  it('supports positive and inverted sections, including nesting', () => {
    const source = '{{#A}}[A {{#C}}C{{/C}}]{{/A}}{{^B}}[not B]{{/B}}{{#B}}hidden{{/B}}';
    expect(renderTemplate(source, context())).toBe('[A C][not B]');
  });

  it('inserts the rendered front and escapes deck and tags', () => {
    expect(renderTemplate('{{@앞면}}|{{@덱}}|{{@태그}}', context())).toBe(
      '<p>FRONT</p>|Group &amp; Deck|one two'
    );
  });

  it('keeps stored field-id references working after a rename', () => {
    const renamed = context({
      fieldIdByName: new Map([
        ['공부', 'f-a'],
        ['B', 'f-b'],
        ['C', 'f-c']
      ])
    });
    expect(renderTemplate('{{f:f-a}}', renamed)).toBe('<p>A</p>');
    expect(renderTemplate('{{공부}}', renamed)).toBe('<p>A</p>');
  });

  it('renders unknown fields as empty and keeps malformed sections literal', () => {
    expect(renderTemplate('x{{missing}}y', context())).toBe('xy');
    expect(renderTemplate('{{#A}}open', context())).toBe('{{#A}}open');
    expect(renderTemplate('close{{/A}}only', context())).toBe('closeonly');
  });

  it('supports the documented whitespace around names', () => {
    expect(renderTemplate('{{ A }}', context())).toBe('<p>A</p>');
  });
});
