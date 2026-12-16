// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import NoteCardList from './NoteCardList.svelte';
import type { NoteListItem } from './model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

const rows: NoteListItem[] = Array.from({ length: 1000 }, (_, index) => ({
  id: `note-${index}`,
  sortText: `Note ${String(index).padStart(4, '0')}`,
  subtitle: '',
  notetype: 'basic',
  notetypeName: '기본',
  deckId: 'deck-1',
  deckLabel: 'JLPT / Vocabulary',
  groupName: 'JLPT',
  tags: [],
  status: 'active',
  nextDueAt: null,
  cardStates: [0],
  suspended: false,
  leech: false,
  updatedAt: NOW,
  searchText: `note ${index}`
}));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('NoteCardList virtual scroll', () => {
  it('renders a bounded window and changes rows after scrolling', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteCardList, { target, props: { rows, timezone: 'UTC', now: NOW } }));
    await tick();

    const cards = () => target.querySelectorAll<HTMLElement>('li.note-card[data-note-card]');
    expect(cards().length).toBeGreaterThan(0);
    expect(cards().length).toBeLessThanOrEqual(20);
    expect(cards()[0]?.getAttribute('data-row-index')).toBe('0');

    const scroller = target.querySelector<HTMLElement>('.card-scroller')!;
    scroller.scrollTop = 66_000;
    scroller.dispatchEvent(new Event('scroll'));
    await tick();
    const firstIndex = Number(cards()[0]?.getAttribute('data-row-index'));
    expect(firstIndex).toBeGreaterThan(400);
    expect(cards().length).toBeLessThanOrEqual(20);
  });
});
