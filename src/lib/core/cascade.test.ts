import { describe, expect, it } from 'vitest';
import { planCascade, type CascadeInput } from './cascade.js';

function input(overrides: Partial<CascadeInput> = {}): CascadeInput {
  return {
    notes: [
      { id: 'n1', deckId: 'd1', deletedAt: null },
      { id: 'n2', deckId: 'd2', deletedAt: null },
      { id: 'n3', deckId: 'd1', deletedAt: 10 }
    ],
    cards: [
      { id: 'c1', noteId: 'n1', deckId: 'd1', deletedAt: null },
      { id: 'c2', noteId: 'n1', deckId: 'd2', deletedAt: null },
      { id: 'c3', noteId: 'n2', deckId: 'd2', deletedAt: null },
      { id: 'c4', noteId: 'n3', deckId: 'd1', deletedAt: null },
      { id: 'c5', noteId: 'n1', deckId: 'd1', deletedAt: 20 }
    ],
    noteTags: [
      { noteId: 'n1', tag: 'a', deletedAt: null },
      { noteId: 'n2', tag: 'b', deletedAt: null },
      { noteId: 'n1', tag: 'c', deletedAt: 30 }
    ],
    ...overrides
  };
}

describe('planCascade', () => {
  it('cascades a note delete to its cards and tags only', () => {
    expect(planCascade(input({ noteIds: ['n1'] }))).toEqual({
      noteIds: ['n1'],
      cardIds: ['c1', 'c2'],
      noteTags: [{ noteId: 'n1', tag: 'a' }]
    });
  });

  it('cascades a deck delete to its notes, cards and tags', () => {
    expect(planCascade(input({ deckIds: ['d1'] }))).toEqual({
      noteIds: ['n1'],
      cardIds: ['c1', 'c2', 'c4'],
      noteTags: [{ noteId: 'n1', tag: 'a' }]
    });
  });

  it('skips tombstones and unknown ids', () => {
    expect(planCascade(input({ noteIds: ['n3', 'missing'] }))).toEqual({
      noteIds: [],
      cardIds: [],
      noteTags: []
    });
  });
});
