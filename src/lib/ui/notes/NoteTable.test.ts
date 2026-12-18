import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import NoteTable from './NoteTable.svelte';
import type { NoteListItem } from './model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

const rows: NoteListItem[] = [
  {
    id: 'n1',
    sortText: 'apple',
    subtitle: '사과',
    notetype: 'basic',
    notetypeName: '기본',
    deckId: 'deck-1',
    deckLabel: 'JLPT / Vocabulary',
    groupName: 'JLPT',
    tags: ['fruit', 'leech'],
    status: 'active',
    nextDueAt: NOW - 1,
    cardStates: [0],
    suspended: false,
    leech: true,
    updatedAt: NOW,
    searchText: 'apple'
  },
  {
    id: 'n2',
    sortText: 'draft note',
    subtitle: '',
    notetype: 'cloze',
    notetypeName: '빈칸 채우기',
    deckId: 'deck-1',
    deckLabel: 'JLPT / Vocabulary',
    groupName: 'JLPT',
    tags: [],
    status: 'draft',
    nextDueAt: null,
    cardStates: [0],
    suspended: true,
    leech: false,
    updatedAt: NOW,
    searchText: 'draft note'
  }
];

describe('NoteTable', () => {
  it('renders sort text, type, deck, tags, status and due columns', () => {
    const { body } = render(NoteTable, {
      props: { rows, timezone: 'UTC', now: NOW, selected: new Set(['n2']) }
    });

    expect(body).toContain('apple');
    expect(body).toContain('JLPT / Vocabulary');
    expect(body).toMatch(
      /<td class="deck[^"]*" title="JLPT \/ Vocabulary"><span class="deck-label[^"]*">JLPT \/ Vocabulary<\/span><\/td>/
    );
    expect(body).toContain('fruit');
    expect(body).toContain('거머리');
    expect(body).toContain('활성');
    expect(body).toContain('초안');
    expect(body).toContain('지금');
    expect(body).toContain('기본');
  });

  it('renders an empty state', () => {
    const { body } = render(NoteTable, {
      props: { rows: [], timezone: 'UTC', now: NOW }
    });
    expect(body).toContain('조건에 맞는 노트가 없습니다');
  });

  it('renders only the virtual window and exposes aria-rowcount for thousands of rows', () => {
    const many = Array.from({ length: 2000 }, (_, index) => ({
      ...rows[0]!,
      id: `note-${index}`,
      sortText: `Note ${String(index).padStart(4, '0')}`,
      subtitle: '',
      tags: [],
      leech: false,
      suspended: false,
      searchText: `note ${index}`
    }));
    const { body } = render(NoteTable, {
      props: { rows: many, timezone: 'UTC', now: NOW }
    });
    const renderedRows = body.match(/data-note-row/g) ?? [];
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThanOrEqual(20);
    expect(body).toContain('aria-rowcount="2001"');
    expect(body).toContain('aria-label="전체 선택"');
    expect(body).toContain('aria-rowindex="2"');
    expect(body).not.toContain('Note 1999');
  });
});
