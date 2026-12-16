import { describe, expect, it } from 'vitest';
import { hrefSuffix } from './paths.js';

describe('hrefSuffix (ui/paths)', () => {
  it('encodes query keys and values and skips nullish entries', () => {
    expect(hrefSuffix({ query: { name: 'JLPT N2 & 회화' } })).toBe(
      '?name=JLPT%20N2%20%26%20%ED%9A%8C%ED%99%94'
    );
    expect(
      hrefSuffix({
        query: { next: '/settings?tab=devices', empty: '', missing: undefined, none: null }
      })
    ).toBe('?next=%2Fsettings%3Ftab%3Ddevices&empty=');
  });

  it('returns an empty suffix when the query is absent or empty', () => {
    expect(hrefSuffix()).toBe('');
    expect(hrefSuffix({ query: {} })).toBe('');
    expect(hrefSuffix({ query: { tab: undefined, other: null } })).toBe('');
  });

  it('appends a normalized fragment after the query string', () => {
    expect(hrefSuffix({ hash: 'install-guide' })).toBe('#install-guide');
    expect(hrefSuffix({ hash: '#install-guide' })).toBe('#install-guide');
    expect(hrefSuffix({ query: { tab: 'devices' }, hash: 'install-guide' })).toBe(
      '?tab=devices#install-guide'
    );
    expect(hrefSuffix({ hash: '#' })).toBe('');
  });
});
