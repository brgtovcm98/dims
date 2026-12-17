// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import Checkbox from './Checkbox.svelte';
import Radio from './Radio.svelte';
import Switch from './Switch.svelte';
import ChoiceHarness from './__fixtures__/ChoiceHarness.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function mountIn(component: unknown, props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  const instance = mount(component as typeof Checkbox, { target, props });
  instances.push(instance);
  return target;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('Checkbox', () => {
  it('renders a native checkbox with size variant, check icon and forwarded attributes', () => {
    const target = mountIn(Checkbox, {
      size: 16,
      checked: true,
      name: 'leech',
      value: 'yes',
      'aria-label': '거머리만',
      disabled: true
    });
    const wrapper = target.querySelector('.checkbox') as HTMLElement;
    expect(wrapper.classList.contains('size-16')).toBe(true);
    const input = target.querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('checkbox');
    expect(input.checked).toBe(true);
    expect(input.disabled).toBe(true);
    expect(input.name).toBe('leech');
    expect(input.value).toBe('yes');
    expect(input.getAttribute('aria-label')).toBe('거머리만');
    const icon = target.querySelector('.checkbox-mark') as HTMLElement;
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.querySelector('svg')).not.toBeNull();
  });

  it('applies indeterminate to the native input and fires onchange through label click', async () => {
    const onchange = vi.fn();
    const target = mountIn(Checkbox, {
      indeterminate: true,
      checked: false,
      onchange,
      'aria-label': '전체 선택'
    });
    await tick();
    const input = target.querySelector('input') as HTMLInputElement;
    expect(input.indeterminate).toBe(true);

    const label = document.createElement('label');
    target.append(label);
    label.append(input);
    input.click();
    await tick();
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(input.checked).toBe(true);
  });
});

describe('Checkbox/Radio bindings', () => {
  it('binds checked and group props through the harness', async () => {
    const target = mountIn(ChoiceHarness, {});
    await tick();
    const checkbox = target.querySelector<HTMLInputElement>('input[aria-label="바인딩 체크"]')!;
    const radioA = target.querySelector<HTMLInputElement>('input[aria-label="그룹 A"]')!;
    const radioB = target.querySelector<HTMLInputElement>('input[aria-label="그룹 B"]')!;
    const toggle = target.querySelector<HTMLInputElement>('input[aria-label="바인딩 스위치"]')!;
    expect(target.querySelector('[data-testid="checkbox-value"]')?.textContent).toBe('false');
    expect(target.querySelector('[data-testid="radio-value"]')?.textContent).toBe('b');
    expect(target.querySelector('[data-testid="switch-value"]')?.textContent).toBe('false');
    expect(radioA.checked).toBe(false);
    expect(radioB.checked).toBe(true);

    checkbox.click();
    radioA.click();
    toggle.click();
    await tick();
    expect(target.querySelector('[data-testid="checkbox-value"]')?.textContent).toBe('true');
    expect(target.querySelector('[data-testid="radio-value"]')?.textContent).toBe('a');
    expect(target.querySelector('[data-testid="switch-value"]')?.textContent).toBe('true');
    expect(checkbox.checked).toBe(true);
    expect(radioA.checked).toBe(true);
    expect(radioB.checked).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});

describe('Radio', () => {
  it('renders a native radio with checked state, forwarded attributes and change handler', async () => {
    const onchange = vi.fn();
    const target = mountIn(Radio, {
      name: 'sort-field',
      value: 'front',
      checked: true,
      'aria-label': '앞면 정렬 기준',
      onchange
    });
    const input = target.querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('radio');
    expect(input.checked).toBe(true);
    expect(input.name).toBe('sort-field');
    expect(input.value).toBe('front');
    expect(input.getAttribute('aria-label')).toBe('앞면 정렬 기준');
    expect(input.getAttribute('role')).toBeNull();
    expect(target.querySelector('.radio-dot')?.getAttribute('aria-hidden')).toBe('true');

    input.checked = false;
    input.click();
    await tick();
    expect(onchange).toHaveBeenCalledTimes(1);
  });

  it('renders an overlay variant without custom visual and forwards size on control variant', () => {
    const overlayTarget = mountIn(Radio, {
      variant: 'overlay',
      name: 'theme',
      value: 'dark',
      group: 'dark',
      'aria-label': '어둡게'
    });
    const overlay = overlayTarget.querySelector('input') as HTMLInputElement;
    expect(overlay.classList.contains('overlay')).toBe(true);
    expect(overlay.checked).toBe(true);
    expect(overlayTarget.querySelector('.radio')).toBeNull();

    const controlTarget = mountIn(Radio, { size: 16, name: 'r', value: 'a' });
    expect(controlTarget.querySelector('.radio')?.classList.contains('size-16')).toBe(true);
  });
});

describe('Switch', () => {
  it('keeps a native checkbox with role=switch and aria-checked, forwarding checked/disabled', async () => {
    const onchange = vi.fn();
    const target = mountIn(Switch, {
      checked: true,
      disabled: true,
      'aria-label': '간격 흩뜨리기(Fuzz)',
      onchange
    });
    const input = target.querySelector('input') as HTMLInputElement;
    expect(input.type).toBe('checkbox');
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.getAttribute('aria-checked')).toBe('true');
    expect(input.checked).toBe(true);
    expect(input.disabled).toBe(true);
    expect(input.getAttribute('aria-label')).toBe('간격 흩뜨리기(Fuzz)');
    expect(target.querySelector('.switch-knob')?.getAttribute('aria-hidden')).toBe('true');

    const enabledTarget = mountIn(Switch, { checked: false, onchange });
    const enabled = enabledTarget.querySelector('input') as HTMLInputElement;
    expect(enabled.getAttribute('aria-checked')).toBe('false');
    enabled.click();
    await tick();
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(enabled.getAttribute('aria-checked')).toBe('true');
  });
});
