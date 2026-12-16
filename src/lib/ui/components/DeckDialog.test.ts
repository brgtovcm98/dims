// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import DeckDialog from './DeckDialog.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function mountDialog(groups: string[] = ['그룹 A']) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(DeckDialog, {
      target,
      props: {
        open: true,
        groups,
        onclose: () => {},
        onsaved: () => {}
      }
    })
  );
  return target;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('DeckDialog', () => {
  it('styles the group input as an editable combobox with the Select standard chevron', () => {
    const target = mountDialog(['그룹 A', '그룹 B']);
    const dialog = target.querySelector('[role="dialog"]') as HTMLElement;
    const control = dialog.querySelector('#deck-dialog-group-control') as HTMLElement;
    expect(control).not.toBeNull();

    const input = dialog.querySelector('#deck-dialog-group-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.tagName).toBe('INPUT');
    expect(input.type).toBe('text');
    expect(input.getAttribute('list')).toBe('deck-groups');
    expect(input.getAttribute('maxlength')).toBe('80');
    expect(input.getAttribute('aria-describedby')).toBe('deck-dialog-group-hint');

    const label = dialog.querySelector('label[for="deck-dialog-group-input"]') as HTMLElement;
    expect(label.textContent?.replace(/\s+/g, ' ').trim()).toBe('그룹 선택');

    const options = [...dialog.querySelectorAll('#deck-groups option')].map((option) =>
      option.getAttribute('value')
    );
    expect(options).toEqual(['그룹 A', '그룹 B']);

    const chevron = control.querySelector('.group-chevron') as HTMLElement;
    expect(chevron).not.toBeNull();
    expect(chevron.getAttribute('aria-hidden')).toBe('true');
    const svg = chevron.querySelector('svg') as SVGElement;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('16');
    expect(svg.getAttribute('height')).toBe('16');
  });
});
