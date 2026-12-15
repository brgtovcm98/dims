import { describe, expect, it } from 'vitest';
import type { NoteTypeField } from '../../shared/types.js';
import {
  STARTER_CARD_CSS,
  analyzeTemplateCode,
  compileTemplate,
  htmlToBlocksPreview,
  insertFieldReference,
  lineStartOffset,
  starterTemplate,
  starterTemplateFromBlocks,
  starterTemplateFromFields,
  templateToBlocks
} from './html-template.js';
import { decompileTemplateHtml, serializeTemplateHtml } from './template.js';
import { NOTE_TYPE_CSS_MAX_BYTES, TEMPLATE_FACE_MAX_BYTES } from './validate.js';

const fields: NoteTypeField[] = [
  { id: 'f1', name: '단어', kind: 'markdown', required: true },
  { id: 'f2', name: '뜻', kind: 'markdown', required: true },
  { id: 'f3', name: '메모', kind: 'markdown', required: false },
  { id: 'f4', name: '예문', kind: 'markdown', required: true }
];

const media = `/media/${'a'.repeat(64)}`;

describe('starterTemplate', () => {
  it('converts the current block layout to HTML with the starter CSS', () => {
    const starter = starterTemplateFromBlocks(
      {
        front: [
          { field_id: 'f1', style: 'title' },
          { field_id: 'f4', style: 'body' }
        ],
        back: [{ field_id: 'f2', style: 'secondary' }]
      },
      fields
    );

    expect(starter.frontHtml).toBe(
      '<div class="block block-title">{{단어}}</div>\n<div class="block block-body">{{예문}}</div>'
    );
    expect(starter.backHtml).toBe('<div class="block block-secondary">{{뜻}}</div>');
    expect(starter.css).toBe(STARTER_CARD_CSS);
    expect(starter.css).toContain('.card');
    expect(starter.css).toContain('--dims-font');
  });

  it('starts a new HTML template from fields: sort field front, required fields back', () => {
    const starter = starterTemplateFromFields(fields, 'f2');
    expect(starter.frontHtml).toBe('<div class="block block-body">{{뜻}}</div>');
    expect(starter.backHtml).toBe(
      '<div class="block block-body">{{단어}}</div>\n<div class="block block-body">{{예문}}</div>'
    );

    const dispatched = starterTemplate({ fields, sortFieldId: 'f1' });
    expect(dispatched.frontHtml).toContain('{{단어}}');
    expect(dispatched.backHtml).toContain('{{뜻}}');
    expect(dispatched.backHtml).toContain('{{예문}}');
    expect(dispatched.backHtml).not.toContain('{{메모}}');
  });

  it('prefers the supplied blocks over field-derived starter code', () => {
    const starter = starterTemplate({
      fields,
      blocks: {
        front: [{ field_id: 'f1', style: 'body' }],
        back: [{ field_id: 'f2', style: 'body' }]
      }
    });
    expect(starter.frontHtml).toBe('<div class="block block-body">{{단어}}</div>');
  });
});

describe('htmlToBlocksPreview / templateToBlocks', () => {
  it('moves referenced fields to body blocks in first-seen order and counts lines', () => {
    const preview = htmlToBlocksPreview(
      '<div>{{단어}}</div>\n{{#뜻}}{{뜻}}{{/뜻}}\n{{단어}}',
      '<section>{{예문}}</section>\n{{@앞면}}',
      fields
    );

    expect(preview.front).toEqual([
      { field_id: 'f1', style: 'body' },
      { field_id: 'f2', style: 'body' }
    ]);
    expect(preview.back).toEqual([{ field_id: 'f4', style: 'body' }]);
    expect(preview.fieldIds).toEqual(['f1', 'f2', 'f4']);
    expect(preview.fieldCount).toBe(3);
    expect(preview.blockCount).toBe(3);
    expect(preview.frontLineCount).toBe(3);
    expect(preview.backLineCount).toBe(2);
    expect(preview.lineCount).toBe(5);

    expect(templateToBlocks({ front_html: '{{f:f1}}', back_html: '{{f:f2}}' }, fields)).toEqual({
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    });
    expect(htmlToBlocksPreview('', '', fields)).toMatchObject({
      lineCount: 0,
      fieldCount: 0,
      blockCount: 0
    });
  });
});

describe('lineStartOffset', () => {
  it('matches the gutter for LF, CRLF, lone CR and empty lines', () => {
    expect(lineStartOffset('a\nb\nc', 1)).toBe(0);
    expect(lineStartOffset('a\nb\nc', 2)).toBe(2);
    expect(lineStartOffset('a\nb\nc', 3)).toBe(4);

    expect(lineStartOffset('a\r\nb\r\nc', 2)).toBe(3);
    expect(lineStartOffset('a\r\nb\r\nc', 3)).toBe(6);

    expect(lineStartOffset('a\rb\rc', 2)).toBe(2);
    expect(lineStartOffset('a\rb\rc', 3)).toBe(4);

    expect(lineStartOffset('a\n\nb', 3)).toBe(3);
    expect(lineStartOffset('a\n', 2)).toBe(2);
    expect(lineStartOffset('abc', 9)).toBe(3);
  });
});

describe('analyzeTemplateCode CRLF/CR line consistency', () => {
  it('reports HTML and CSS warnings on the same lines as the gutter', () => {
    const crlf = analyzeTemplateCode({
      fields,
      frontHtml: '{{단어}}\r\n\r\n<script>x</script>',
      backHtml: '{{뜻}}',
      css: '/*\r\n@import url(x);\r\n*/\r.card { overflow: visible; color: red; }'
    });
    expect(crlf.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_tag',
          line: 3
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'css',
          code: 'sanitize_css_property',
          line: 4
        })
      ])
    );
    expect(crlf.warnings.filter((issue) => issue.section === 'css')).toHaveLength(1);

    const cr = analyzeTemplateCode({
      fields,
      frontHtml: '{{단어}}\r\r<script>x</script>',
      backHtml: '{{뜻}}',
      css: '.card { contain: none; color: red; }'
    });
    expect(cr.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_tag',
          line: 3
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'css',
          code: 'sanitize_css_property',
          line: 1
        })
      ])
    );
  });
});

describe('field reference insertion', () => {
  it('inserts {{필드}} at the caret and replaces a selection', () => {
    expect(insertFieldReference('<div></div>', 5, 5, fields[0])).toEqual({
      value: '<div>{{단어}}</div>',
      selectionStart: 11,
      selectionEnd: 11
    });
    expect(insertFieldReference('ab', 1, 1, '뜻')).toEqual({
      value: 'a{{뜻}}b',
      selectionStart: 6,
      selectionEnd: 6
    });
    expect(insertFieldReference('abcd', 3, 1, '단어')).toEqual({
      value: 'a{{단어}}d',
      selectionStart: 7,
      selectionEnd: 7
    });
    expect(insertFieldReference('abc', 99, 99, '단어').value).toBe('abc{{단어}}');
  });
});

describe('analyzeTemplateCode / compileTemplate', () => {
  it('reports errors with face and line numbers, including size limits', () => {
    const analysis = analyzeTemplateCode({
      fields,
      frontHtml: 'line 1\n{{없는필드}}\n{{@앞면}}',
      backHtml: '{{#단어}}open',
      css: ''
    });

    expect(analysis.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          section: 'front',
          code: 'template_unknown_field',
          line: 2
        }),
        expect.objectContaining({
          severity: 'error',
          section: 'front',
          code: 'template_front_self_reference',
          line: 3
        }),
        expect.objectContaining({
          severity: 'error',
          section: 'back',
          code: 'template_unclosed_zone',
          line: 1
        })
      ])
    );
    expect(analysis.warnings).toEqual([]);

    const tooLarge = analyzeTemplateCode({
      fields,
      frontHtml: 'x'.repeat(TEMPLATE_FACE_MAX_BYTES + 1),
      backHtml: '{{단어}}',
      css: 'x'.repeat(NOTE_TYPE_CSS_MAX_BYTES + 1)
    });
    expect(tooLarge.errors.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['template_html_too_large', 'css_too_large'])
    );
  });

  it('reports sanitizing removals as line-numbered warnings and allows saving', () => {
    const analysis = analyzeTemplateCode({
      fields,
      frontHtml:
        '<div>{{단어}}</div>\n<script>alert(1)</script>\n<img src="https://evil.test/a.png" onerror="x">\n<a href="javascript:alert(1)">x</a>',
      backHtml: '<div style="color:red">{{뜻}}</div>',
      css: '.bad { background: url(https://evil.test/a.png); }\n@import url(https://evil.test/a.css);'
    });

    expect(analysis.errors).toEqual([]);
    expect(analysis.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_tag',
          line: 2
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_url',
          line: 3
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_attribute',
          line: 3
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'front',
          code: 'sanitize_url',
          line: 4
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'back',
          code: 'sanitize_attribute',
          line: 1
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'css',
          code: 'sanitize_css_url',
          line: 1
        }),
        expect.objectContaining({
          severity: 'warning',
          section: 'css',
          code: 'sanitize_css_directive',
          line: 2
        })
      ])
    );
  });

  it('does not warn for allowed /media/<sha256> references', () => {
    const analysis = analyzeTemplateCode({
      fields,
      frontHtml: `<div>{{단어}}<img src="${media}"></div>`,
      backHtml: `{{뜻}}<audio src="${media}"></audio>`,
      css: `.x { background: url(${media}); }`
    });
    expect(analysis.issues).toEqual([]);
  });

  it('compiles display names to stored ids and decompiles them back', () => {
    const compiled = compileTemplate('{{#단어}}{{단어}}{{/단어}} {{뜻}}', fields, 'front');
    expect(compiled.errors).toEqual([]);
    expect(compiled.stored).toBe('{{#f:f1}}{{f:f1}}{{/f:f1}} {{f:f2}}');
    expect(compiled.fieldIds).toEqual(['f1', 'f2']);

    expect(decompileTemplateHtml(compiled.stored, fields)).toBe(
      '{{#단어}}{{단어}}{{/단어}} {{뜻}}'
    );
    expect(serializeTemplateHtml(decompileTemplateHtml('{{f:missing}}', fields), fields)).toBe(
      '{{f:missing}}'
    );
    expect(
      analyzeTemplateCode({ fields, frontHtml: '{{단어}}', backHtml: '{{@앞면}}' }).errors
    ).toEqual([]);
  });
});
