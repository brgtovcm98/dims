// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import NoteFilters from './NoteFilters.svelte';
import { EMPTY_FILTERS } from './model.js';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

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
});
