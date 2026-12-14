import { describe, expect, it } from 'vitest';
import { buildLeechOps, checkLeech } from './leech.js';

describe('leech detection (test 3)', () => {
  it('notifies when the threshold is reached, then every half threshold', () => {
    expect(checkLeech(7, 8, 8)).toEqual({ leech: true, notify: true });
    expect(checkLeech(8, 9, 8)).toEqual({ leech: true, notify: false });
    expect(checkLeech(11, 12, 8)).toEqual({ leech: true, notify: true });
    expect(checkLeech(12, 13, 8)).toEqual({ leech: true, notify: false });
    expect(checkLeech(7, 7, 8)).toEqual({ leech: false, notify: false });
  });

  it('builds tag and optional suspend ops', () => {
    const suspendOps = buildLeechOps({
      noteId: 'note-1',
      cardId: 'card-1',
      settings: { leechAction: 'tag_and_suspend' }
    });
    expect(suspendOps.map((op) => op.entity)).toEqual(['note_tag', 'card']);

    const tagOnlyOps = buildLeechOps({
      noteId: 'note-1',
      cardId: 'card-1',
      settings: { leechAction: 'tag_only' }
    });
    expect(tagOnlyOps.map((op) => op.entity)).toEqual(['note_tag']);
  });
});
