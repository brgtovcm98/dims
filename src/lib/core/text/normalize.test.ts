import { describe, expect, it } from 'vitest';
import { checksum, normalizeGroupName, normalizeSortText, normalizeTag } from './normalize.js';

describe('normalizeSortText', () => {
  it('applies NFC, trim, single spaces and lowercase', () => {
    expect(normalizeSortText('  \u1100\u1161  Hello   World  ')).toBe('\uac00 hello world');
  });
});

describe('checksum', () => {
  it('is deterministic and fits a signed 53-bit integer', async () => {
    const first = await checksum('  Hello   World ');
    const second = await checksum('hello world');
    expect(first).toBe(second);
    expect(Number.isSafeInteger(first)).toBe(true);
    expect(first).toBeGreaterThanOrEqual(-(2 ** 52));
    expect(first).toBeLessThan(2 ** 52);
  });

  it('changes with the sort text', async () => {
    expect(await checksum('alpha')).not.toBe(await checksum('beta'));
  });
});

describe('normalizeTag', () => {
  it('lowercases, trims, maps whitespace and trims :: segments', () => {
    expect(normalizeTag('  English :: Phrasal Verbs  ')).toBe('english::phrasal_verbs');
    expect(normalizeTag('A  B')).toBe('a_b');
    expect(normalizeTag('a::')).toBe('a');
    expect(normalizeTag('::a')).toBe('a');
    expect(normalizeTag('   ')).toBe('');
  });
});

describe('normalizeGroupName', () => {
  it('trims and turns empty values into null', () => {
    expect(normalizeGroupName('  JLPT N2  ')).toBe('JLPT N2');
    expect(normalizeGroupName('   ')).toBeNull();
    expect(normalizeGroupName('')).toBeNull();
    expect(normalizeGroupName(null)).toBeNull();
    expect(normalizeGroupName(undefined)).toBeNull();
  });
});
