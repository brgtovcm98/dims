import { describe, expect, it } from 'vitest';
import { decodeHtmlEntities, hasFieldValue, hasValidMediaReference, plainText } from './plain.js';

const HASH = 'b'.repeat(64);

describe('hasFieldValue', () => {
  it('ignores empty, whitespace and markdown-formatting-only values', () => {
    for (const value of [
      '',
      '   ',
      '\n\t',
      '**',
      '---',
      '<br>',
      '```',
      '`',
      '&nbsp;',
      '{{c1::}}'
    ]) {
      expect(hasFieldValue(value), value).toBe(false);
    }
  });

  it('counts text, numbers and emoji', () => {
    for (const value of ['word', '42', '😀', '**bold**', '_italic_', '{{c1::answer}}']) {
      expect(hasFieldValue(value), value).toBe(true);
    }
  });

  it('counts a valid media reference even when nothing else remains', () => {
    expect(hasFieldValue(`![](/media/${HASH})`)).toBe(true);
    expect(hasFieldValue(`[sound:${HASH}]`)).toBe(true);
    expect(hasFieldValue(`<img src="/media/${HASH}">`)).toBe(true);
    expect(hasValidMediaReference(`![alt](/media/${HASH})`)).toBe(true);
    expect(hasValidMediaReference('![alt](/media/not-a-hash)')).toBe(false);
  });
});

describe('plainText', () => {
  it('strips markdown markers and keeps readable text', () => {
    expect(plainText('**Hello** _world_')).toBe('Hello world');
    expect(plainText('# Heading\n- item')).toBe('Heading item');
    expect(plainText('[link](https://example.com)')).toBe('link');
    expect(plainText(`![alt text](/media/${HASH})`)).toBe('alt text');
    expect(plainText(`[sound:${HASH}]`)).toBe('');
  });

  it('removes cloze syntax and hints but keeps the answer', () => {
    expect(plainText('A {{c1::word::noun}} B')).toBe('A word B');
  });

  it('decodes HTML entities', () => {
    expect(decodeHtmlEntities('a&nbsp;b&amp;c&#65;&#x42;')).toBe('a b&cAB');
  });

  it('keeps out-of-range, surrogate and NUL numeric entities as raw text', () => {
    for (const raw of ['&#1114112;', '&#x110000;', '&#xD800;', '&#xDFFF;', '&#0;', '&#x0;']) {
      expect(decodeHtmlEntities(`a${raw}b`)).toBe(`a${raw}b`);
    }
    expect(decodeHtmlEntities('&#x10FFFF;')).toBe(String.fromCodePoint(0x10ffff));
    expect(plainText('a &#1114112; b')).toBe('a &#1114112; b');
    expect(plainText('&#0;')).toBe('&#0;');
    expect(hasFieldValue('&#xD800;')).toBe(true);
  });
});
