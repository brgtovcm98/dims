// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import DeckTable from './DeckTable.svelte';
import type { DeckSummary, GroupSummary } from '../state/home.svelte.js';

vi.mock('$app/paths', () => ({
  resolve: (path: string, params?: Record<string, string>) =>
    path === '/(local)/study/[deckId]' ? `/study/${params?.deckId}` : path.replace('/(local)', '')
}));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function deck(overrides: Partial<DeckSummary> & { id: string; name: string }): DeckSummary {
  return {
    groupName: null,
    description: '',
    newCount: 0,
    learningCount: 0,
    reviewCount: 0,
    total: 0,
    done: false,
    ...overrides
  };
}

const groups: GroupSummary[] = [
  {
    name: '일본어',
    decks: [
      deck({
        id: 'd1',
        name: 'JLPT N2 어휘',
        groupName: '일본어',
        newCount: 8,
        learningCount: 3,
        reviewCount: 24
      }),
      deck({
        id: 'd2',
        name: '일상 회화',
        groupName: '일본어',
        newCount: 4,
        learningCount: 1,
        reviewCount: 14
      })
    ],
    newCount: 12,
    learningCount: 4,
    reviewCount: 38,
    total: 54
  }
];
const ungrouped = [
  deck({ id: 'd3', name: '영어 표현', newCount: 3, learningCount: 0, reviewCount: 8 }),
  deck({ id: 'd4', name: '독서 노트', done: true })
];

function mountTable(onrename = vi.fn(), onedit = vi.fn(), ondelete = vi.fn()): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(DeckTable, {
      target,
      props: { groups, ungrouped, onrename, onedit, ondelete }
    })
  );
  return target;
}

describe('C3 DeckTable', () => {
  it('renders one table with column headings, group rows and top-level ungrouped decks', async () => {
    const target = mountTable();
    await tick();
    const headers = [...target.querySelectorAll('thead th')].map((item) =>
      item.textContent?.trim()
    );
    expect(headers).toEqual(['덱 이름', '신규', '학습 중', '복습', '작업']);
    expect(target.querySelectorAll('tr.group-row')).toHaveLength(1);
    expect(target.querySelectorAll('tr.deck-row')).toHaveLength(4);
    expect(target.querySelectorAll('tr.deck-row.nested')).toHaveLength(2);
    expect(target.querySelector('tr.deck-row .done')?.textContent?.trim()).toBe('완료');
    expect(target.textContent).toContain('JLPT N2 어휘');
    expect(target.textContent).toContain('영어 표현');
  });

  it('collapses and expands a group with its toggle button', async () => {
    const target = mountTable();
    await tick();
    const toggle = target.querySelector<HTMLButtonElement>('button.group-toggle');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(target.querySelectorAll('tr.deck-row')).toHaveLength(4);

    toggle?.click();
    await tick();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelectorAll('tr.deck-row')).toHaveLength(2);
    expect(target.textContent).not.toContain('JLPT N2 어휘');
    expect(target.textContent).toContain('영어 표현');

    toggle?.click();
    await tick();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(target.querySelectorAll('tr.deck-row')).toHaveLength(4);
  });

  it('wires group rename and deck edit/delete menu actions', async () => {
    const onrename = vi.fn();
    const onedit = vi.fn();
    const ondelete = vi.fn();
    const target = mountTable(onrename, onedit, ondelete);
    await tick();

    target.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.click();
    await tick();
    await tick();
    const renameItem = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === '그룹 이름 변경'
    );
    renameItem?.click();
    await tick();
    expect(onrename).toHaveBeenCalledWith('일본어');

    const deckMenu = target.querySelector<HTMLButtonElement>(
      'tr.deck-row[data-deck-id="d1"] button[aria-haspopup="menu"]'
    )!;
    expect(deckMenu.getAttribute('aria-label')).toBe('JLPT N2 어휘 덱 메뉴');
    expect(target.querySelector('details.deck-menu')).toBeNull();

    deckMenu.click();
    await tick();
    await tick();
    const editItem = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === '덱 수정'
    );
    expect(editItem).not.toBeUndefined();
    editItem?.click();
    await tick();
    expect(onedit).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
    expect(target.querySelector('[role="menu"]')).toBeNull();

    deckMenu.click();
    await tick();
    await tick();
    const deleteItem = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === '덱 삭제'
    );
    expect(deleteItem).not.toBeUndefined();
    deleteItem?.click();
    await tick();
    expect(ondelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });
});
