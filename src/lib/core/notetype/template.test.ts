import { describe, expect, it } from 'vitest';
import type { NoteTypeField } from '../../shared/types.js';
import { analyzeTemplateFace, lineOf } from './template.js';

const fields: NoteTypeField[] = [
  { id: 'f1', name: 'Front', kind: 'markdown', required: true },
  { id: 'f2', name: '뒷면', kind: 'markdown', required: false }
];

describe('analyzeTemplateFace', () => {
  it('resolves names, ids and condition zones to field ids', () => {
    const analysis = analyzeTemplateFace(
      '{{Front}} {{f:f2}} {{#Front}}x{{/Front}} {{^뒷면}}y{{/뒷면}}',
      fields,
      'front'
    );
    expect(analysis.fieldIds).toEqual(['f1', 'f2']);
    expect(analysis.issues).toEqual([]);
    expect(analysis.usesFrontReference).toBe(false);
  });

  it('reports unknown references with 1-based line numbers', () => {
    const analysis = analyzeTemplateFace('ok\n{{missing}}\n', fields, 'front');
    expect(analysis.issues).toEqual([
      expect.objectContaining({ code: 'template_unknown_field', line: 2 })
    ]);
  });

  it('rejects {{@앞면}} on the front but allows it on the back', () => {
    const front = analyzeTemplateFace('{{@앞면}}', fields, 'front');
    expect(front.issues).toEqual([
      expect.objectContaining({ code: 'template_front_self_reference', line: 1 })
    ]);

    const back = analyzeTemplateFace('{{@앞면}}{{@덱}}{{@태그}}', fields, 'back');
    expect(back.issues).toEqual([]);
    expect(back.usesFrontReference).toBe(true);
  });

  it('reports unclosed and mismatched zones', () => {
    const unclosed = analyzeTemplateFace('{{#Front}}x', fields, 'front');
    expect(unclosed.issues).toEqual([
      expect.objectContaining({ code: 'template_unclosed_zone', line: 1 })
    ]);

    const mismatch = analyzeTemplateFace('{{#Front}}x{{/뒷면}}', fields, 'front');
    expect(mismatch.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'template_zone_mismatch', line: 1 })])
    );
  });
});

describe('lineOf', () => {
  it('counts LF, CRLF and lone CR newlines before the index', () => {
    expect(lineOf('a\nb\nc', 0)).toBe(1);
    expect(lineOf('a\nb\nc', 2)).toBe(2);
    expect(lineOf('a\nb\nc', 4)).toBe(3);

    expect(lineOf('a\r\nb\r\nc', 0)).toBe(1);
    expect(lineOf('a\r\nb\r\nc', 3)).toBe(2);
    expect(lineOf('a\r\nb\r\nc', 6)).toBe(3);

    expect(lineOf('a\rb\rc', 0)).toBe(1);
    expect(lineOf('a\rb\rc', 2)).toBe(2);
    expect(lineOf('a\rb\rc', 4)).toBe(3);

    expect(lineOf('a\n\nb', 3)).toBe(3);
    expect(lineOf('a\n', 2)).toBe(2);
  });

  it('reports unknown references after CRLF and lone CR on the real line', () => {
    expect(analyzeTemplateFace('line1\r\n{{missing}}', fields, 'front').issues).toEqual([
      expect.objectContaining({ code: 'template_unknown_field', line: 2 })
    ]);
    expect(analyzeTemplateFace('line1\r{{missing}}', fields, 'front').issues).toEqual([
      expect.objectContaining({ code: 'template_unknown_field', line: 2 })
    ]);
    expect(analyzeTemplateFace('line1\n\n{{missing}}', fields, 'front').issues).toEqual([
      expect.objectContaining({ code: 'template_unknown_field', line: 3 })
    ]);
  });
});
