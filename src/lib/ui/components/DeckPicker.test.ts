// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import DeckPicker from './DeckPicker.svelte';
import { deckPickerOptionLabel, groupDeckPickerOptions } from './deck-picker.js';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('DeckPicker', () => {
  it('groups decks by optgroup and keeps ungrouped decks at the top level', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(DeckPicker, {
        target,
        props: {
          id: 'deck-picker',
          'aria-label': '대상 덱',
          placeholder: '덱을 선택하세요',
          value: 'top',
          options: [
            { id: 'top', label: '최상위 덱', group: null },
            { id: 'word', label: '영어 / 단어', group: '영어' },
            {
              id: 'local',
              label: '로컬 덱',
              group: null,
              disabled: true,
              suffix: ' (동기화 필요)'
            },
            { id: 'kanji', label: 'JLPT / 한자', group: 'JLPT' }
          ]
        }
      })
    );
    await tick();

    const select = target.querySelector('select') as HTMLSelectElement;
    expect(select.id).toBe('deck-picker');
    expect(select.getAttribute('aria-label')).toBe('대상 덱');
    expect(select.value).toBe('top');

    const topOptions = [...select.children].filter((child) => child.tagName === 'OPTION');
    expect(topOptions.map((option) => option.textContent?.trim())).toEqual([
      '덱을 선택하세요',
      '최상위 덱',
      '로컬 덱 (동기화 필요)'
    ]);
    expect((topOptions[1] as HTMLOptionElement).disabled).toBe(false);
    expect((topOptions[2] as HTMLOptionElement).disabled).toBe(true);

    const groups = [...select.querySelectorAll('optgroup')];
    expect(groups.map((group) => group.label).sort()).toEqual(['JLPT', '영어']);
    const byLabel = new Map(groups.map((group) => [group.label, group]));
    expect(byLabel.get('영어')?.querySelector('option')?.textContent?.trim()).toBe('영어 / 단어');
    expect(byLabel.get('JLPT')?.querySelector('option')?.textContent?.trim()).toBe('JLPT / 한자');
  });

  it('builds grouped options without duplicating ungrouped decks into optgroups', () => {
    const grouped = groupDeckPickerOptions([
      { id: 'b', label: 'B', group: '그룹 B' },
      { id: 'a', label: 'A', group: null },
      { id: 'c', label: 'C', group: '그룹 A' }
    ]);
    expect(grouped.ungrouped.map((option) => option.id)).toEqual(['a']);
    expect(grouped.groups.map((group) => group.name)).toEqual(['그룹 A', '그룹 B']);
    expect(
      deckPickerOptionLabel({
        id: 'x',
        label: '그룹 / 덱',
        group: '그룹',
        suffix: ' (동기화 필요)'
      })
    ).toBe('그룹 / 덱 (동기화 필요)');
  });
});
