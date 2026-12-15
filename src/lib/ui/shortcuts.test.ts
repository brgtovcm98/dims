import { describe, expect, it } from 'vitest';
import { REVEAL_INPUT_GUARD_MS, resolveStudyKey } from './shortcuts.js';

const base = { revealed: false, inputFocused: false, msSinceReveal: 0 };

describe('study shortcuts', () => {
  it('reveals with Space/Enter and rates after reveal', () => {
    expect(resolveStudyKey({ key: ' ' }, base)).toBe('reveal');
    expect(resolveStudyKey({ key: 'Enter' }, base)).toBe('reveal');
    expect(resolveStudyKey({ key: ' ' }, { ...base, revealed: true, msSinceReveal: 500 })).toBe(
      'good'
    );
    expect(resolveStudyKey({ key: 'Enter' }, { ...base, revealed: true })).toBeNull();
  });

  it('maps 1-4 to ratings only after the 300ms guard', () => {
    const revealed = { ...base, revealed: true, msSinceReveal: REVEAL_INPUT_GUARD_MS - 1 };
    expect(resolveStudyKey({ key: '3' }, revealed)).toBeNull();
    expect(
      resolveStudyKey({ key: '3' }, { ...revealed, msSinceReveal: REVEAL_INPUT_GUARD_MS })
    ).toBe('good');
    expect(resolveStudyKey({ key: '1' }, { ...revealed, msSinceReveal: 400 })).toBe('again');
    expect(resolveStudyKey({ key: '2' }, { ...revealed, msSinceReveal: 400 })).toBe('hard');
    expect(resolveStudyKey({ key: '4' }, { ...revealed, msSinceReveal: 400 })).toBe('easy');
  });

  it('keeps only Enter in the typed-answer input', () => {
    const focused = { ...base, inputFocused: true };
    expect(resolveStudyKey({ key: 'Enter' }, focused)).toBe('reveal');
    expect(
      resolveStudyKey({ key: '3' }, { ...focused, revealed: true, msSinceReveal: 500 })
    ).toBeNull();
    expect(resolveStudyKey({ key: ' ' }, focused)).toBeNull();
    expect(resolveStudyKey({ key: 'e' }, focused)).toBeNull();
  });

  it('supports undo, edit, bury and suspend', () => {
    expect(resolveStudyKey({ key: 'z', ctrlKey: true }, base)).toBe('undo');
    expect(resolveStudyKey({ key: 'z', metaKey: true }, base)).toBe('undo');
    expect(resolveStudyKey({ key: 'e' }, base)).toBe('edit');
    expect(resolveStudyKey({ key: '-' }, base)).toBe('bury-card');
    expect(resolveStudyKey({ key: '=' }, base)).toBe('bury-note');
    expect(resolveStudyKey({ key: '@' }, base)).toBe('suspend');
  });

  it('ignores composition, dialogs and unrelated keys', () => {
    expect(resolveStudyKey({ key: ' ', isComposing: true }, base)).toBeNull();
    expect(resolveStudyKey({ key: ' ', altKey: true }, base)).toBeNull();
    for (const key of [' ', '1', 'e', '-', '=', '@']) {
      expect(resolveStudyKey({ key }, { ...base, dialogOpen: true })).toBeNull();
    }
    expect(
      resolveStudyKey(
        { key: '1' },
        { ...base, revealed: true, msSinceReveal: 500, dialogOpen: true }
      )
    ).toBeNull();
    expect(resolveStudyKey({ key: 'q' }, base)).toBeNull();
  });
});
