import { describe, expect, it } from 'vitest';
import { mixNew } from './mix.js';

describe('new/review mixing', () => {
  it('keeps every card and does not put all new cards at the end', () => {
    const mixed = mixNew(['r1', 'r2', 'r3', 'r4'], ['n1', 'n2']);
    expect(mixed).toHaveLength(6);
    expect(mixed.filter((entry) => entry.startsWith('n'))).toEqual(['n1', 'n2']);
    expect(mixed.slice(-2)).not.toEqual(['n1', 'n2']);
  });

  it('returns the original list when one side is empty', () => {
    expect(mixNew(['r1', 'r2'], [])).toEqual(['r1', 'r2']);
    expect(mixNew([], ['n1', 'n2'])).toEqual(['n1', 'n2']);
  });
});
