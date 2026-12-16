// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import Select from './Select.svelte';
import SelectHarness from './__fixtures__/SelectHarness.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function mountIn(
  target: HTMLElement,
  component: typeof Select | typeof SelectHarness,
  props: Record<string, unknown>
) {
  document.body.append(target);
  targets.push(target);
  const instance =
    component === Select
      ? mount(Select, { target, props })
      : mount(SelectHarness, { target, props });
  instances.push(instance);
  return instance;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('Select', () => {
  it('renders a native select with forwarded attributes and an aria-hidden chevron', () => {
    const target = document.createElement('div');
    mountIn(target, Select, {
      size: 'standard',
      value: 'b',
      id: 'deck-select',
      name: 'deck',
      'aria-label': '대상 덱',
      disabled: true
    });

    const wrapper = target.querySelector('.select-field');
    expect(wrapper?.classList.contains('standard')).toBe(true);
    expect(wrapper?.classList.contains('disabled')).toBe(true);

    const select = target.querySelector('select') as HTMLSelectElement;
    expect(select.id).toBe('deck-select');
    expect(select.name).toBe('deck');
    expect(select.getAttribute('aria-label')).toBe('대상 덱');
    expect(select.disabled).toBe(true);

    const chevron = target.querySelector('.select-chevron') as HTMLElement;
    expect(chevron.getAttribute('aria-hidden')).toBe('true');
    expect(chevron.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('binds the selected value and forwards change/input handlers', async () => {
    const target = document.createElement('div');
    const changes: string[] = [];
    const inputs: string[] = [];
    mountIn(target, SelectHarness, {
      onchange: (event: Event) => changes.push((event.target as HTMLSelectElement).value),
      oninput: (event: Event) => inputs.push((event.target as HTMLSelectElement).value)
    });

    const select = target.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('a');
    expect(target.querySelector('[data-testid="bound-value"]')?.textContent).toBe('a');

    select.value = 'c';
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(select.value).toBe('c');
    expect(target.querySelector('[data-testid="bound-value"]')?.textContent).toBe('c');
    expect(changes).toEqual(['c']);
    expect(inputs).toEqual(['c']);
  });

  it('renders optgroup children and disabled state', async () => {
    const target = document.createElement('div');
    mountIn(target, SelectHarness, { disabled: true });
    await tick();
    const select = target.querySelector('select') as HTMLSelectElement;
    const groups = [...select.querySelectorAll('optgroup')];
    expect(groups.map((group) => group.label)).toEqual(['그룹 A', '그룹 B']);
    expect(groups[0]?.querySelectorAll('option')).toHaveLength(2);
    expect(select.querySelectorAll('option')).toHaveLength(3);
    expect(select.disabled).toBe(true);
  });
});
