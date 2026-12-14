import { describe, expect, it } from 'vitest';
import { diffTypedAnswer } from './typediff.js';

describe('typed answer diff', () => {
  it('marks an exact match as good', () => {
    expect(diffTypedAnswer('Paris', 'Paris')).toEqual({
      html: '<span class="typeGood">Paris</span>',
      good: 5,
      bad: 0,
      missed: 0
    });
  });

  it('separates a wrong character from a missed one', () => {
    expect(diffTypedAnswer('Parys', 'Paris')).toEqual({
      html:
        '<span class="typeGood">Par</span>' +
        '<span class="typeBad">y</span>' +
        '<span class="typeMissed">i</span>' +
        '<span class="typeGood">s</span>',
      good: 4,
      bad: 1,
      missed: 1
    });
  });

  it('marks missing trailing characters', () => {
    expect(diffTypedAnswer('Pari', 'Paris')).toEqual({
      html: '<span class="typeGood">Pari</span><span class="typeMissed">s</span>',
      good: 4,
      bad: 0,
      missed: 1
    });
  });

  it('marks extra characters as bad', () => {
    expect(diffTypedAnswer('Pariss', 'Paris')).toEqual({
      html: '<span class="typeGood">Paris</span><span class="typeBad">s</span>',
      good: 5,
      bad: 1,
      missed: 0
    });
  });

  it('ignores leading and trailing whitespace only', () => {
    expect(diffTypedAnswer('  Paris\t', 'Paris ').html).toBe('<span class="typeGood">Paris</span>');
    expect(diffTypedAnswer('Pa ris', 'Paris').bad).toBe(1);
  });

  it('escapes markup in both sides', () => {
    expect(diffTypedAnswer('<b>', '<b>').html).toBe('<span class="typeGood">&lt;b&gt;</span>');
  });

  it('handles empty input and answer', () => {
    expect(diffTypedAnswer('', 'abc')).toEqual({
      html: '<span class="typeMissed">abc</span>',
      good: 0,
      bad: 0,
      missed: 3
    });
    expect(diffTypedAnswer('abc', '')).toEqual({
      html: '<span class="typeBad">abc</span>',
      good: 0,
      bad: 3,
      missed: 0
    });
    expect(diffTypedAnswer('  ', '  ')).toEqual({
      html: '',
      good: 0,
      bad: 0,
      missed: 0
    });
  });
});
