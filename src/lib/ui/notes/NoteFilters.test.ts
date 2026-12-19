// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { render } from '@testing-library/svelte';
import type { NoteTypeRow } from '../../client/db/tables.js';
import NoteFilters from './NoteFilters.svelte';
import NoteFiltersHarness from './__fixtures__/NoteFiltersHarness.svelte';
import { EMPTY_FILTERS, type NoteListItem } from './model.js';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function item(overrides: Partial<NoteListItem> & { id: string }): NoteListItem {
  return {
    sortText: overrides.id,
    subtitle: '',
    notetype: 'basic',
    notetypeName: 'Basic',
    deckId: 'deck-1',
    deckLabel: 'Deck 1',
    groupName: null,
    tags: [],
    status: 'active',
    nextDueAt: null,
    cardStates: [],
    suspended: false,
    leech: false,
    updatedAt: 0,
    searchText: overrides.id,
    ...overrides
  };
}

const typeRows = [
  { id: 'basic', name: 'Basic' },
  { id: 'custom', name: 'Custom' }
] as NoteTypeRow[];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('NoteFilters (P04 C6)', () => {
  it('keeps the one-line filters and all advanced filters in the filter panel', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(NoteFilters, {
        target,
        props: {
          filters: { ...EMPTY_FILTERS, status: 'draft', leech: true },
          deckOptions: [],
          types: [],
          allTags: ['fruit']
        }
      })
    );
    await tick();

    expect(target.querySelector('.filters input[type="search"]')).not.toBeNull();
    expect(target.querySelectorAll('.filters .select-chip')).toHaveLength(3);
    const filterButton = [...target.querySelectorAll<HTMLButtonElement>('.filters button')].find(
      (button) => button.textContent?.includes('필터')
    );
    expect(filterButton).toBeTruthy();
    expect(filterButton?.getAttribute('aria-expanded')).toBe('false');
    expect(filterButton?.textContent).toContain('2');
    expect(target.querySelector('#note-filter-panel')).toBeNull();

    filterButton?.click();
    await tick();
    const panel = target.querySelector('#note-filter-panel');
    expect(panel).not.toBeNull();
    for (const label of ['노트 상태', '카드 상태', '보류', '거머리만']) {
      expect(panel?.textContent).toContain(label);
    }
    expect(panel?.querySelectorAll('[role="combobox"]')).toHaveLength(3);
    const leech = panel?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(leech?.checked).toBe(true);

    const reset = [...(panel?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
      (button) => button.textContent?.trim() === '필터 초기화'
    );
    expect(reset).toBeTruthy();
    reset?.click();
    await tick();
    expect(
      target.querySelector<HTMLInputElement>('#note-filter-panel input[type="checkbox"]')?.checked
    ).toBe(false);
    expect(target.querySelector('#note-filter-panel [role="combobox"] .value')?.textContent).toBe(
      '전체'
    );
  });

  it('normalizes missing deck, note type and tag filters to all and filters the visible rows with the normalized values', async () => {
    const items = [
      item({ id: 'a', tags: ['fruit'] }),
      item({
        id: 'b',
        deckId: 'deck-2',
        deckLabel: 'Deck 2',
        notetype: 'custom',
        notetypeName: 'Custom',
        tags: ['other']
      })
    ];
    const props = {
      initialFilters: {
        ...EMPTY_FILTERS,
        deck: 'deck:gone',
        notetype: 'gone',
        tag: 'gone'
      },
      items,
      deckOptions: [
        { value: 'deck:deck-1', label: 'Deck 1', group: null },
        { value: 'deck:deck-2', label: 'Deck 2', group: null }
      ],
      types: typeRows,
      allTags: ['fruit', 'other']
    };
    const view = render(NoteFiltersHarness, { props });
    try {
      await tick();
      await tick();
      expect(view.getByTestId('filter-values').textContent).toBe('all|all|all');
      expect(view.getByTestId('visible-ids').textContent).toBe('a,b');
      expect(
        [...view.container.querySelectorAll('[role="combobox"] .value')].map(
          (element) => element.textContent
        )
      ).toEqual(['모든 덱', '노트 유형', '태그']);
    } finally {
      await view.unmount();
      view.container.remove();
    }
  });

  it('normalizes filters and visible rows when options change and the selected value disappears', async () => {
    const items = [
      item({ id: 'a', tags: ['fruit'] }),
      item({
        id: 'b',
        deckId: 'deck-2',
        deckLabel: 'Deck 2',
        notetype: 'custom',
        notetypeName: 'Custom',
        tags: ['other']
      })
    ];
    const props = {
      initialFilters: {
        ...EMPTY_FILTERS,
        deck: 'deck:deck-1',
        notetype: 'basic',
        tag: 'fruit'
      },
      items,
      deckOptions: [
        { value: 'deck:deck-1', label: 'Deck 1', group: null },
        { value: 'deck:deck-2', label: 'Deck 2', group: null }
      ],
      types: typeRows,
      allTags: ['fruit', 'other']
    };
    const view = render(NoteFiltersHarness, { props });
    try {
      await tick();
      await tick();
      expect(view.getByTestId('filter-values').textContent).toBe('deck:deck-1|basic|fruit');
      expect(view.getByTestId('visible-ids').textContent).toBe('a');

      await view.rerender({ ...props, deckOptions: [], types: [], allTags: [] });
      await tick();
      await tick();
      expect(view.getByTestId('filter-values').textContent).toBe('all|all|all');
      expect(view.getByTestId('visible-ids').textContent).toBe('a,b');
      expect(
        [...view.container.querySelectorAll('[role="combobox"] .value')].map(
          (element) => element.textContent
        )
      ).toEqual(['모든 덱', '노트 유형', '태그']);
    } finally {
      await view.unmount();
      view.container.remove();
    }
  });
});
