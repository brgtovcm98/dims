import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition, NoteTypeField } from '../../shared/types.js';
import {
  NOTE_TYPE_CSS_MAX_BYTES,
  TEMPLATE_FACE_MAX_BYTES,
  cssSanitizeWarnings,
  htmlSanitizeWarnings,
  toStoredNoteTypeDefinition,
  validateNoteTypeDefinition
} from './validate.js';

const markdown = (id: string, name: string, required = true): NoteTypeField => ({
  id,
  name,
  kind: 'markdown',
  required
});

function blocksDefinition(overrides: Partial<NoteTypeDefinition> = {}): NoteTypeDefinition {
  return {
    fields: [markdown('f1', 'Front'), markdown('f2', 'Back', false)],
    sort_field_id: 'f1',
    templates: [
      {
        id: 't1',
        name: 'Front to back',
        mode: 'blocks',
        front: [{ field_id: 'f1', style: 'body' }],
        back: [{ field_id: 'f2', style: 'body' }]
      }
    ],
    css: '',
    ...overrides
  };
}

function htmlDefinition(overrides: Partial<NoteTypeDefinition> = {}): NoteTypeDefinition {
  return {
    fields: [markdown('f1', 'Front'), markdown('f2', 'Back', false)],
    sort_field_id: 'f1',
    templates: [
      {
        id: 'h1',
        name: 'HTML',
        mode: 'html',
        front_html: '{{f:f1}}',
        back_html: '{{f:f2}}'
      }
    ],
    css: '',
    ...overrides
  };
}

const codes = (definition: NoteTypeDefinition) =>
  validateNoteTypeDefinition(definition).errors.map((issue) => issue.code);

describe('validateNoteTypeDefinition — fields', () => {
  it('accepts a valid custom definition', () => {
    expect(validateNoteTypeDefinition(blocksDefinition()).errors).toEqual([]);
    expect(validateNoteTypeDefinition(htmlDefinition()).errors).toEqual([]);
  });

  it('rejects empty, duplicate and malformed field names', () => {
    expect(
      codes(
        blocksDefinition({
          fields: [markdown('f1', '  '), markdown('f2', 'f2')]
        })
      )
    ).toContain('field_name_empty');

    expect(
      codes(
        blocksDefinition({
          fields: [markdown('f1', 'Front'), markdown('f2', ' Front ')]
        })
      )
    ).toContain('field_name_duplicate');

    expect(
      codes(
        blocksDefinition({
          fields: [markdown('f1', 'Front {x}'), markdown('f2', 'f2')]
        })
      )
    ).toContain('field_name_invalid_character');

    for (const prefix of ['#', '^', '/', '@']) {
      expect(
        codes(
          blocksDefinition({
            fields: [markdown('f1', `${prefix}Front`), markdown('f2', 'f2')]
          })
        )
      ).toContain('field_name_invalid_prefix');
    }
  });

  it('rejects duplicate field ids and unknown kinds', () => {
    expect(
      codes(
        blocksDefinition({
          fields: [markdown('f1', 'One'), markdown('f1', 'Two')]
        })
      )
    ).toContain('field_id_duplicate');

    expect(
      codes(
        blocksDefinition({
          fields: [
            { id: 'f1', name: 'Front', kind: 'video' as never, required: true },
            markdown('f2', 'Back', false)
          ]
        })
      )
    ).toContain('field_kind_invalid');
  });

  it('requires a sort field that is a required markdown field', () => {
    expect(codes(blocksDefinition({ sort_field_id: 'missing' }))).toContain('sort_field_missing');

    expect(
      codes(
        blocksDefinition({
          fields: [markdown('f1', 'Front', false), markdown('f2', 'Back', false)]
        })
      )
    ).toContain('sort_field_not_required');

    expect(
      codes(
        blocksDefinition({
          fields: [
            { id: 'f1', name: 'Front', kind: 'image', required: true },
            markdown('f2', 'Back', false)
          ]
        })
      )
    ).toContain('sort_field_not_text');
  });
});

describe('validateNoteTypeDefinition — templates', () => {
  it('requires at least one template with unique ids', () => {
    expect(codes(blocksDefinition({ templates: [] }))).toContain('templates_empty');

    const template = blocksDefinition().templates[0];
    expect(codes(blocksDefinition({ templates: [template, { ...template }] }))).toContain(
      'template_id_duplicate'
    );
  });

  it('rejects missing fields, duplicate blocks and unknown styles', () => {
    expect(
      codes(
        blocksDefinition({
          templates: [
            {
              id: 't1',
              name: 'Bad',
              mode: 'blocks',
              front: [{ field_id: 'nope', style: 'body' }],
              back: [{ field_id: 'f2', style: 'body' }]
            }
          ]
        })
      )
    ).toEqual(expect.arrayContaining(['template_field_missing', 'template_face_empty']));

    expect(
      codes(
        blocksDefinition({
          templates: [
            {
              id: 't1',
              name: 'Duplicate',
              mode: 'blocks',
              front: [
                { field_id: 'f1', style: 'body' },
                { field_id: 'f1', style: 'title' }
              ],
              back: [{ field_id: 'f2', style: 'body' }]
            }
          ]
        })
      )
    ).toContain('template_face_duplicate');

    expect(
      codes(
        blocksDefinition({
          templates: [
            {
              id: 't1',
              name: 'Style',
              mode: 'blocks',
              front: [{ field_id: 'f1', style: 'huge' as never }],
              back: [{ field_id: 'f2', style: 'body' }]
            }
          ]
        })
      )
    ).toContain('template_block_style_invalid');
  });

  it('reports HTML errors with line numbers', () => {
    const unknown = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: 'line 1\n{{f:missing}}\n',
            back_html: '{{f:f2}}'
          }
        ]
      })
    );
    expect(unknown.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'template_unknown_field', line: 2 })])
    );

    const unclosed = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{#f:f1}}open',
            back_html: '{{f:f2}}'
          }
        ]
      })
    );
    expect(unclosed.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'template_unclosed_zone', line: 1 })])
    );

    const mismatch = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{#f:f1}}x{{/f:f2}}',
            back_html: '{{f:f2}}'
          }
        ]
      })
    );
    expect(mismatch.errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'template_zone_mismatch', line: 1 })])
    );
  });

  it('rejects {{@앞면}} on the front face', () => {
    const result = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{@앞면}}{{f:f1}}',
            back_html: '{{f:f2}}'
          }
        ]
      })
    );
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'template_front_self_reference', line: 1 })
      ])
    );
  });

  it('accepts a back face that only inherits the front face', () => {
    expect(
      codes(
        htmlDefinition({
          templates: [
            {
              id: 'h1',
              name: 'HTML',
              mode: 'html',
              front_html: '{{f:f1}}',
              back_html: '{{@앞면}}'
            }
          ]
        })
      )
    ).toEqual([]);
  });

  it('rejects HTML and CSS over the 32KB limits', () => {
    expect(
      codes(
        htmlDefinition({
          templates: [
            {
              id: 'h1',
              name: 'HTML',
              mode: 'html',
              front_html: 'x'.repeat(TEMPLATE_FACE_MAX_BYTES + 1),
              back_html: '{{f:f2}}'
            }
          ]
        })
      )
    ).toContain('template_html_too_large');

    expect(codes(blocksDefinition({ css: 'x'.repeat(NOTE_TYPE_CSS_MAX_BYTES + 1) }))).toContain(
      'css_too_large'
    );
  });
});

describe('validateNoteTypeDefinition — sanitizing warnings', () => {
  it('warns about removed tags, attributes, URLs and CSS rules without blocking saving', () => {
    const result = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html:
              '<script>alert(1)</script><img src="https://example.com/a.png" onerror="x">{{f:f1}}',
            back_html: '{{f:f2}}'
          }
        ],
        css: '@import url(https://example.com/a.css); .x { background: url(https://example.com/b.png); }'
      })
    );

    expect(result.errors).toEqual([]);
    const warningCodes = result.warnings.map((issue) => issue.code);
    expect(warningCodes).toEqual(
      expect.arrayContaining([
        'sanitize_tag',
        'sanitize_attribute',
        'sanitize_url',
        'sanitize_css_directive',
        'sanitize_css_url'
      ])
    );
  });

  it('does not warn about /media/<sha256> URLs', () => {
    const hash = 'a'.repeat(64);
    const result = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: `<img src="/media/${hash}">{{f:f1}}`,
            back_html: `{{f:f2}}<audio src="/media/${hash}"></audio>`
          }
        ],
        css: `.x { background: url(/media/${hash}); }`
      })
    );
    expect(result.warnings).toEqual([]);
  });
});

describe('sanitizing warnings — shared allow-list and CSS comments', () => {
  it('warns about unquoted src, disallowed tags and disallowed attributes', () => {
    const warnings = htmlSanitizeWarnings(
      '<img src=https://evil.test/a.png alt="ok">\n' +
        '<marquee>hi</marquee>\n' +
        '<svg></svg>\n' +
        '<video></video>\n' +
        '<div id="x" target="_blank" aria-label="ok" data-foo="bar">{{f:f1}}</div>'
    );
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'sanitize_url', line: 1 }),
        expect.objectContaining({ code: 'sanitize_tag', line: 2 }),
        expect.objectContaining({ code: 'sanitize_tag', line: 3 }),
        expect.objectContaining({ code: 'sanitize_tag', line: 4 }),
        expect.objectContaining({ code: 'sanitize_attribute', line: 5 })
      ])
    );
    const line5 = warnings
      .filter((issue) => issue.line === 5)
      .map((issue) => issue.message)
      .join(' ');
    expect(line5).toContain('"id"');
    expect(line5).toContain('"target"');
    expect(line5).toContain('"data-foo"');
    expect(line5).not.toContain('aria-label');
  });

  it('does not warn about @import or url() inside CSS comments', () => {
    expect(
      cssSanitizeWarnings(
        '/* @import url(https://evil.test/a.css);\n' +
          ' * background: url(https://evil.test/x.png);\n' +
          ' */\n' +
          '.card { color: red; }'
      )
    ).toEqual([]);
  });

  it('warns about removed :host selectors, containment declarations and @layer rules', () => {
    const warnings = cssSanitizeWarnings(
      ':host(.card-host) { contain: none !important; }\n' +
        '@layer evil { .x { color: red; } }\n' +
        '.card { overflow: visible; color: blue; }'
    );
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'sanitize_css_selector', line: 1 }),
        expect.objectContaining({ code: 'sanitize_css_directive', line: 2 }),
        expect.objectContaining({ code: 'sanitize_css_property', line: 3 })
      ])
    );
  });

  it('warns about unbalanced CSS syntax without blocking saving', () => {
    const result = validateNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{f:f1}}',
            back_html: '{{f:f2}}'
          }
        ],
        css: '.balanced { color: blue; }\n.x { color: rgb(0'
      })
    );
    expect(result.errors).toEqual([]);
    const syntaxWarnings = result.warnings.filter((issue) => issue.code === 'sanitize_css_syntax');
    expect(syntaxWarnings).toHaveLength(1);
    expect(syntaxWarnings[0]).toMatchObject({ code: 'sanitize_css_syntax', line: 2 });
  });
});

describe('toStoredNoteTypeDefinition', () => {
  it('rewrites display names to id references', () => {
    const stored = toStoredNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{Front}} {{#Front}}x{{/Front}} {{@앞면}}',
            back_html: '{{^Back}}none{{/Back}}'
          }
        ]
      })
    );
    const template = stored.templates[0];
    expect(template.mode).toBe('html');
    if (template.mode === 'html') {
      expect(template.front_html).toBe('{{f:f1}} {{#f:f1}}x{{/f:f1}} {{@앞면}}');
      expect(template.back_html).toBe('{{^f:f2}}none{{/f:f2}}');
    }
  });

  it('keeps stored references valid after a display-name rename', () => {
    const stored = toStoredNoteTypeDefinition(
      htmlDefinition({
        templates: [
          {
            id: 'h1',
            name: 'HTML',
            mode: 'html',
            front_html: '{{Front}}',
            back_html: '{{Back}}'
          }
        ]
      })
    );

    const renamed: NoteTypeDefinition = {
      ...stored,
      fields: [markdown('f1', 'Renamed front'), markdown('f2', 'Renamed back', false)]
    };
    expect(validateNoteTypeDefinition(renamed).errors).toEqual([]);
  });
});
