// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import NoteCardList from './NoteCardList.svelte';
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
    tags: ['fruit'],
    status: 'active',
    nextDueAt: NOW - 1,
    cardStates: [0],
    suspended: true,
    leech: true,
    updatedAt: NOW,
    searchText: 'apple 사과'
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
    suspended: false,
    leech: false,
    updatedAt: NOW,
    searchText: 'draft note'
  }
];

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('NoteCardList (P04 C6 mobile cards)', () => {
  it('renders title, subtitle, status badge, deck, due and selection state', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(NoteCardList, {
        target,
        props: { rows, selected: new Set(['n2']), timezone: 'UTC', now: NOW }
      })
    );
    await tick();

    const cards = target.querySelectorAll('li.note-card');
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('apple');
    expect(cards[0].textContent).toContain('사과');
    expect(cards[0].textContent).toContain('활성');
    expect(cards[0].textContent).toContain('JLPT / Vocabulary');
    expect(cards[0].textContent).toContain('다음 복습: 지금');
    expect(cards[0].textContent).toContain('거머리');
    expect(cards[0].textContent).toContain('보류');
    expect(cards[1].textContent).toContain('초안');

    const selectedBox = target.querySelector<HTMLInputElement>(
      'input[aria-label="draft note 선택"]'
    );
    expect(selectedBox?.checked).toBe(true);
    expect(cards[1].classList.contains('selected')).toBe(true);
  });

  it('starts selection from the checkbox area', async () => {
    const onToggle = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(NoteCardList, {
        target,
        props: { rows, selected: new Set<string>(), timezone: 'UTC', now: NOW, onToggle }
      })
    );
    await tick();

    target.querySelector<HTMLInputElement>('input[aria-label="apple 선택"]')?.click();
    await tick();
    expect(onToggle).toHaveBeenCalledWith('n1');
  });
});
