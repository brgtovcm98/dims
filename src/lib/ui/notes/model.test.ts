import { describe, expect, it } from 'vitest';
import type {
  CardRow,
  DeckRow,
  NoteRow,
  NoteTagRow,
  NoteTypeRow,
  SettingsRow
} from '../../client/db/tables.js';
import { defaultSettingsRow } from '../../client/db/mappers.js';
import {
  buildDeckFilterOptions,
  buildNoteListItems,
  countReviewBadge,
  deckLabel,
  defaultNoteTypeId,
  EMPTY_FILTERS,
  filterNoteItems,
  findDuplicateNote,
  formatDue,
  parseNoteTab,
  statusLabel
} from './model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

function note(overrides: Partial<NoteRow> & { id: string }): NoteRow {
  return {
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'apple', back: '사과' },
    sort_text: 'apple',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...overrides
  };
}

function card(overrides: Partial<CardRow> & { id: string; note_id: string }): CardRow {
  return {
    template_id: null,
    card_ord: 0,
    deck_id: 'deck-1',
    state: 0,
    due_at: NOW,
    stability: null,
    stability_fast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    last_review_at: null,
    suspended: 0,
    buried_until: null,
    model_version: 'FSRS-7',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...overrides
  };
}

const decks: DeckRow[] = [
  {
    id: 'deck-1',
    group_name: 'JLPT',
    name: 'Vocabulary',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  },
  {
    id: 'deck-2',
    group_name: null,
    name: 'Top level',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  }
];

const types: NoteTypeRow[] = [
  {
    id: 'basic',
    name: '기본',
    current_version_id: 'basic@1',
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  }
];

const settings: SettingsRow = (() => {
  const row = defaultSettingsRow(NOW);
  return { ...row, timezone: 'UTC', day_start_hour: 4, leech_threshold: 8 };
})();

function tags(noteId: string, ...values: string[]): NoteTagRow[] {
  return values.map((tag) => ({
    note_id: noteId,
    tag,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  }));
}

describe('defaultNoteTypeId', () => {
  it('prefers active basic over UUIDv7 user types regardless of storage order', () => {
    expect(
      defaultNoteTypeId([
        { id: '01900000-0000-7000-8000-000000000001', archived_at: null },
        { id: 'basic', archived_at: null },
        { id: 'cloze', archived_at: null }
      ])
    ).toBe('basic');
  });

  it('falls back to the first active type when basic is archived or missing', () => {
    expect(
      defaultNoteTypeId([
        { id: '01900000-0000-7000-8000-000000000001', archived_at: null },
        { id: 'basic', archived_at: NOW }
      ])
    ).toBe('01900000-0000-7000-8000-000000000001');
    expect(
      defaultNoteTypeId([
        { id: 'basic', archived_at: NOW },
        { id: 'reversed', archived_at: NOW }
      ])
    ).toBe('');
  });
});

describe('buildNoteListItems', () => {
  it('projects sort text, type, deck, tags, status and due', () => {
    const items = buildNoteListItems({
      notes: [
        note({ id: 'n1' }),
        note({ id: 'n2', status: 'draft', sort_text: 'banana', fields: { front: 'banana' } })
      ],
      cards: [
        card({ id: 'c1', note_id: 'n1', due_at: NOW + 60_000 }),
        card({ id: 'c2', note_id: 'n1', due_at: NOW + 30_000, card_ord: 1 }),
        card({ id: 'c3', note_id: 'n2', suspended: 1 })
      ],
      tags: [...tags('n1', 'fruit', 'leech')],
      decks,
      types,
      settings
    });

    expect(items[0]).toMatchObject({
      id: 'n1',
      subtitle: '사과',
      deckLabel: 'JLPT / Vocabulary',
      notetypeName: '기본',
      tags: ['fruit', 'leech'],
      status: 'active',
      nextDueAt: NOW + 30_000,
      suspended: false,
      leech: true
    });
    expect(items[1]).toMatchObject({ status: 'draft', suspended: true, subtitle: '' });
  });

  it('detects leeches from lapses as well as the tag', () => {
    const items = buildNoteListItems({
      notes: [note({ id: 'n1' })],
      cards: [card({ id: 'c1', note_id: 'n1', lapses: 8 })],
      tags: [],
      decks,
      types,
      settings
    });
    expect(items[0].leech).toBe(true);
  });

  it('ignores deleted notes, cards and tags', () => {
    const items = buildNoteListItems({
      notes: [note({ id: 'n1' }), note({ id: 'gone', deleted_at: 1 })],
      cards: [card({ id: 'c1', note_id: 'n1', deleted_at: 2 })],
      tags: tags('n1', 'hidden').map((row) => ({ ...row, deleted_at: 3 })),
      decks,
      types,
      settings
    });
    expect(items).toHaveLength(1);
    expect(items[0].tags).toEqual([]);
    expect(items[0].nextDueAt).toBeNull();
  });
});

describe('filterNoteItems', () => {
  const base = buildNoteListItems({
    notes: [
      note({ id: 'n1', sort_text: 'apple', fields: { front: 'apple' } }),
      note({
        id: 'n2',
        sort_text: 'banana',
        notetype: 'cloze',
        deck_id: 'deck-2',
        status: 'pending_delete',
        fields: { text: '{{c1::banana}}' }
      }),
      note({ id: 'n3', sort_text: 'cherry', fields: { front: 'cherry' } })
    ],
    cards: [
      card({ id: 'c1', note_id: 'n1', state: 2 }),
      card({ id: 'c2', note_id: 'n1', suspended: 1 }),
      card({ id: 'c3', note_id: 'n2', state: 1 })
    ],
    tags: [...tags('n1', 'fruit'), ...tags('n3', 'veg')],
    decks,
    types,
    settings
  });

  it('filters by text using normalized plain text', () => {
    expect(
      filterNoteItems(base, { ...EMPTY_FILTERS, search: '  BANANA ' }).map((row) => row.id)
    ).toEqual(['n2']);
  });

  it('filters by group, deck, tag, type and status', () => {
    const ids = (patch: Partial<typeof EMPTY_FILTERS>) =>
      filterNoteItems(base, { ...EMPTY_FILTERS, ...patch }).map((row) => row.id);

    expect(ids({ deck: 'group:JLPT' })).toEqual(['n1', 'n3']);
    expect(ids({ deck: 'deck:deck-2' })).toEqual(['n2']);
    expect(ids({ tag: 'veg' })).toEqual(['n3']);
    expect(ids({ notetype: 'cloze' })).toEqual(['n2']);
    expect(ids({ status: 'pending_delete' })).toEqual(['n2']);
  });

  it('filters by card state, suspension and leech', () => {
    const ids = (patch: Partial<typeof EMPTY_FILTERS>) =>
      filterNoteItems(base, { ...EMPTY_FILTERS, ...patch }).map((row) => row.id);

    expect(ids({ cardState: 'review' })).toEqual(['n1']);
    expect(ids({ cardState: 'learning' })).toEqual(['n2']);
    expect(ids({ suspended: 'yes' })).toEqual(['n1']);
    expect(ids({ suspended: 'no' })).toEqual(['n2', 'n3']);
  });

  it('shows only draft and pending_delete in the review tab', () => {
    const review = filterNoteItems(base, { ...EMPTY_FILTERS, tab: 'review' });
    expect(review.map((row) => row.id)).toEqual(['n2']);
    expect(countReviewBadge(base)).toBe(1);
    const withDraft = buildNoteListItems({
      notes: [
        note({ id: 'n-active', status: 'active' }),
        note({ id: 'n-draft', status: 'draft' }),
        note({ id: 'n-pending', status: 'pending_delete' }),
        note({ id: 'n-deleted-draft', status: 'draft', deleted_at: NOW })
      ],
      cards: [],
      tags: [],
      decks,
      types,
      settings
    });
    expect(countReviewBadge(withDraft)).toBe(2);
    expect(
      filterNoteItems(withDraft, { ...EMPTY_FILTERS, tab: 'review' }).map((row) => row.id)
    ).toEqual(['n-draft', 'n-pending']);
  });

  it('sorts by sort text then id', () => {
    expect(filterNoteItems(base, EMPTY_FILTERS).map((row) => row.id)).toEqual(['n1', 'n2', 'n3']);
  });
});

describe('deck options and labels', () => {
  it('puts group-wide options before decks', () => {
    const options = buildDeckFilterOptions(decks);
    expect(options[0]).toEqual({ value: 'group:JLPT', label: 'JLPT (그룹 전체)', group: 'JLPT' });
    expect(options.map((option) => option.value)).toContain('deck:deck-2');
  });

  it('labels top-level and grouped decks', () => {
    expect(deckLabel(decks[0])).toBe('JLPT / Vocabulary');
    expect(deckLabel(decks[1])).toBe('Top level');
    expect(deckLabel(undefined)).toBe('알 수 없는 덱');
  });
});

describe('formatDue and duplicates', () => {
  it('formats now, future and empty due dates', () => {
    expect(formatDue(null, NOW, 'UTC')).toBe('—');
    expect(formatDue(NOW - 1, NOW, 'UTC')).toBe('지금');
    const future = formatDue(Date.parse('2026-02-03T04:05:00.000Z'), NOW, 'UTC');
    expect(future).not.toBe('지금');
    expect(future).toContain('2');
  });

  it('finds duplicates by notetype and checksum, excluding self and tombstones', () => {
    const notes = [
      note({ id: 'n1', checksum: 7 }),
      note({ id: 'n2', checksum: 7 }),
      note({ id: 'n3', checksum: 7, deleted_at: 1 }),
      note({ id: 'n4', notetype: 'cloze', checksum: 7 })
    ];
    expect(findDuplicateNote(notes, 'basic', 7, 'n1')?.id).toBe('n2');
    expect(findDuplicateNote(notes, 'basic', 7, 'n2')?.id).toBe('n1');
    expect(findDuplicateNote(notes, 'cloze', 7, 'n1')?.id).toBe('n4');
  });

  it('labels statuses', () => {
    expect(statusLabel('active')).toBe('활성');
    expect(statusLabel('draft')).toBe('초안');
    expect(statusLabel('pending_delete')).toBe('삭제 대기');
  });

  it('parses the P04 tab deep-link query and falls back to notes', () => {
    expect(parseNoteTab('review')).toBe('review');
    expect(parseNoteTab('notes')).toBe('notes');
    expect(parseNoteTab('unknown')).toBe('notes');
    expect(parseNoteTab('')).toBe('notes');
    expect(parseNoteTab(null)).toBe('notes');
    expect(parseNoteTab(undefined)).toBe('notes');
  });
});
