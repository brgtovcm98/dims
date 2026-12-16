import { describe, expect, it } from 'vitest';
import { resolveAvailableDeckName } from './deck-upsert.js';
import { decideNoteTypeUpdate } from './note-type-upsert.js';
import { deckNameKey } from './util.js';

describe('resolveAvailableDeckName', () => {
  it('keeps the requested name when no active deck in the group uses it', () => {
    const taken = new Set([deckNameKey('Other', 'English')]);
    expect(resolveAvailableDeckName('Group', 'English', taken)).toEqual({
      name: 'English',
      renamed: false
    });
  });

  it('appends the first free numeric suffix case-insensitively within the same group', () => {
    const taken = new Set([
      deckNameKey('Group', 'english'),
      deckNameKey('Group', 'ENGLISH (2)'),
      deckNameKey(null, 'english'),
      deckNameKey(null, 'English (2)')
    ]);
    expect(resolveAvailableDeckName('Group', 'English', taken)).toEqual({
      name: 'English (3)',
      renamed: true
    });
    expect(resolveAvailableDeckName(null, 'English', taken)).toEqual({
      name: 'English (3)',
      renamed: true
    });
  });
});

describe('decideNoteTypeUpdate', () => {
  const existing = {
    updatedAt: 1_000,
    deviceId: 'device-a',
    currentVersionId: 'type@v1',
    archivedAt: 2_000
  };

  it('keeps an archived type archived and lets a new version move the pointer', () => {
    expect(
      decideNoteTypeUpdate(
        existing,
        'type@v2',
        true,
        { updatedAt: 1_000, deviceId: 'device-a' },
        null
      )
    ).toEqual({ archivedAt: 2_000, pointerWins: true, metadataWins: false });
  });

  it('uses version id order only for equal timestamps and never moves the pointer for replayed versions', () => {
    expect(
      decideNoteTypeUpdate(
        existing,
        'type@v0',
        true,
        { updatedAt: 1_000, deviceId: 'device-a' },
        null
      ).pointerWins
    ).toBe(false);

    expect(
      decideNoteTypeUpdate(
        existing,
        'type@v2',
        false,
        { updatedAt: 1_000, deviceId: 'device-a' },
        null
      ).pointerWins
    ).toBe(false);
  });

  it('applies LWW metadata updates and preserves pointer when a rename loses', () => {
    expect(
      decideNoteTypeUpdate(
        existing,
        'type@v2',
        true,
        { updatedAt: 1_001, deviceId: 'device-b' },
        null
      )
    ).toMatchObject({ pointerWins: true, metadataWins: true });

    expect(
      decideNoteTypeUpdate(
        existing,
        'type@v2',
        true,
        { updatedAt: 999, deviceId: 'device-z' },
        null
      )
    ).toMatchObject({ pointerWins: false, metadataWins: false });

    expect(
      decideNoteTypeUpdate(
        { ...existing, deviceId: 'device-a' },
        'type@v2',
        true,
        { updatedAt: 1_000, deviceId: 'device-b' },
        null
      )
    ).toMatchObject({ pointerWins: true, metadataWins: true });
  });
});
