import { describe, expect, it } from 'vitest';
import { clozeOrdinals, hasNestedCloze, scanCloze, stripClozeAnswers } from './cloze.js';

describe('scanCloze', () => {
  it('collects distinct cloze numbers in ascending order', () => {
    expect(clozeOrdinals('{{c2::b}} {{c1::a}} {{c1::again}}')).toEqual([1, 2]);
    expect(clozeOrdinals('no cloze here')).toEqual([]);
    expect(clozeOrdinals('{{c3::x::hint}}')).toEqual([3]);
  });

  it('allows single braces inside answers and hints', () => {
    const scan = scanCloze('{{c1::a}b}} and {{c2::{shape}::hint}x}}');
    expect(scan.tokens.map((token) => token.answer)).toEqual(['a}b', '{shape}']);
    expect(scan.tokens[1].hint).toBe('hint}x');
    expect(clozeOrdinals('{{c1::a}b}}')).toEqual([1]);
  });

  it('treats a nested opener as literal text and still finds the inner token', () => {
    const nested = '{{c1::outer {{c2::inner}} }}';
    expect(hasNestedCloze(nested)).toBe(true);
    expect(clozeOrdinals(nested)).toEqual([2]);
    expect(scanCloze(nested).tokens[0].answer).toBe('inner');
  });

  it('does not flag ordinary repeated numbers or brace-only text as nested', () => {
    expect(scanCloze('{{c1::same}} and {{c1::same}}').nested).toBe(false);
    expect(scanCloze('{{c1::a {{ smile }} b}}').nested).toBe(false);
    expect(scanCloze('{{c1::a {{code}} b}}').nested).toBe(false);
  });

  it('leaves unclosed tokens as literal text', () => {
    expect(scanCloze('broken {{c1::never closed').tokens).toHaveLength(0);
  });
});

describe('stripClozeAnswers', () => {
  it('replaces tokens with answers and drops hints', () => {
    expect(stripClozeAnswers('A {{c1::word::noun}} B')).toBe('A word B');
    expect(stripClozeAnswers('{{c1::}}')).toBe('');
    expect(stripClozeAnswers('{{c1::a}b}}')).toBe('a}b');
  });
});
