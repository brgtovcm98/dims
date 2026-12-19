// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import PopupMenuHarness from './__fixtures__/PopupMenuHarness.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
});

async function flush(): Promise<void> {
  await tick();
  await tick();
}

function key(target: Element, name: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
}

function mountMenu(
  props: {
    label?: string;
    align?: 'right' | 'left';
    border?: 'default' | 'line';
    onaction?: (action: string) => void;
    disabledIndices?: number[];
  } = {}
): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(PopupMenuHarness, { target, props }));
  return target;
}

function triggerOf(target: ParentNode): HTMLButtonElement {
  const trigger = target.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!trigger) throw new Error('popup trigger missing');
  return trigger;
}

function itemsOf(target: ParentNode): HTMLElement[] {
  return [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

describe('PopupMenu', () => {
  it('exposes menu semantics and renders the menu only while open', async () => {
    const target = mountMenu({ label: '예문 메뉴', border: 'line' });
    await tick();
    const trigger = triggerOf(target);
    expect(trigger.getAttribute('aria-label')).toBe('예문 메뉴');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const controls = trigger.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(target.querySelector('details')).toBeNull();

    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = target.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.id).toBe(controls);
    expect(menu?.getAttribute('aria-label')).toBe('예문 메뉴');
    expect(menu?.classList.contains('line')).toBe(true);
    expect(itemsOf(target).map((item) => item.textContent?.trim())).toEqual([
      '첫 항목',
      '둘째 항목',
      '셋째 항목'
    ]);
    expect(document.activeElement).toBe(itemsOf(target)[0]);
  });

  it('closes on trigger re-toggle and recreates the menu on re-open', async () => {
    const target = mountMenu();
    await tick();
    const trigger = triggerOf(target);

    trigger.click();
    await flush();
    expect(target.querySelector('[role="menu"]')).not.toBeNull();
    const firstMenu = target.querySelector('[role="menu"]');

    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();

    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const reopened = target.querySelector('[role="menu"]');
    expect(reopened).not.toBeNull();
    expect(reopened).not.toBe(firstMenu);
    expect(itemsOf(target)).toHaveLength(3);
  });

  it('closes on outside click but keeps the menu open on inside clicks', async () => {
    const target = mountMenu();
    await tick();
    const trigger = triggerOf(target);
    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    target
      .querySelector<HTMLElement>('.menu-panel')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(target.querySelector('[role="menu"]')).not.toBeNull();

    target.querySelector<HTMLElement>('[data-testid="outside"]')?.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });

  it('moves through items with the keyboard and restores focus to the trigger on Escape', async () => {
    const target = mountMenu();
    await tick();
    const trigger = triggerOf(target);
    trigger.focus();

    key(trigger, 'ArrowDown');
    await flush();
    let items = itemsOf(target);
    expect(document.activeElement).toBe(items[0]);

    key(items[0], 'ArrowDown');
    await flush();
    expect(document.activeElement).toBe(items[1]);
    key(items[1], 'ArrowDown');
    await flush();
    expect(document.activeElement).toBe(items[2]);
    key(items[2], 'ArrowDown');
    await flush();
    items = itemsOf(target);
    expect(document.activeElement).toBe(items[0]);
    key(items[0], 'End');
    await flush();
    expect(document.activeElement).toBe(items[2]);
    key(items[2], 'Home');
    await flush();
    expect(document.activeElement).toBe(items[0]);

    key(items[0], 'Escape');
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    key(trigger, 'ArrowUp');
    await flush();
    items = itemsOf(target);
    expect(document.activeElement).toBe(items[2]);
    key(items[2], 'Tab');
    await flush();
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });

  const disabledCases: Array<{ name: string; disabledIndices: number[] }> = [
    { name: '첫 항목', disabledIndices: [0] },
    { name: '중간 항목', disabledIndices: [1] },
    { name: '마지막 항목', disabledIndices: [2] }
  ];

  for (const scenario of disabledCases) {
    it(`skips a disabled ${scenario.name} during keyboard navigation and entry`, async () => {
      const target = mountMenu({ disabledIndices: scenario.disabledIndices });
      await tick();
      const trigger = triggerOf(target);
      const enabled = [0, 1, 2].filter((index) => !scenario.disabledIndices.includes(index));
      trigger.focus();

      key(trigger, 'ArrowDown');
      await flush();
      const items = itemsOf(target);
      expect(items).toHaveLength(3);
      for (const index of scenario.disabledIndices) {
        expect((items[index] as HTMLButtonElement).disabled).toBe(true);
      }
      expect(document.activeElement).toBe(items[enabled[0]]);

      for (let step = 1; step <= enabled.length; step += 1) {
        const from = items[enabled[(step - 1) % enabled.length]];
        key(from, 'ArrowDown');
        await flush();
        expect(document.activeElement).toBe(items[enabled[step % enabled.length]]);
      }

      key(items[enabled[0]], 'ArrowUp');
      await flush();
      expect(document.activeElement).toBe(items[enabled[enabled.length - 1]]);
      key(items[enabled[enabled.length - 1]], 'ArrowUp');
      await flush();
      expect(document.activeElement).toBe(items[enabled[enabled.length - 2]]);
      key(document.activeElement!, 'Home');
      await flush();
      expect(document.activeElement).toBe(items[enabled[0]]);
      key(document.activeElement!, 'End');
      await flush();
      expect(document.activeElement).toBe(items[enabled[enabled.length - 1]]);

      key(document.activeElement!, 'Escape');
      await flush();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(target.querySelector('[role="menu"]')).toBeNull();
      expect(document.activeElement).toBe(trigger);

      key(trigger, 'ArrowUp');
      await flush();
      expect(document.activeElement).toBe(itemsOf(target)[enabled[enabled.length - 1]]);
      key(document.activeElement!, 'Escape');
      await flush();
      expect(document.activeElement).toBe(trigger);

      key(trigger, 'ArrowDown');
      await flush();
      expect(document.activeElement).toBe(itemsOf(target)[enabled[0]]);
    });
  }

  it('does not throw or move focus when every menuitem is disabled', async () => {
    const target = mountMenu({ disabledIndices: [0, 1, 2] });
    await tick();
    const trigger = triggerOf(target);
    trigger.focus();

    key(trigger, 'ArrowDown');
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = target.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(itemsOf(target)).toHaveLength(3);
    expect(document.activeElement).toBe(trigger);

    for (const name of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      menu!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
      await flush();
      expect(document.activeElement).toBe(trigger);
    }
    key(menu!, 'Escape');
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes through close() when an item is activated', async () => {
    const onaction = vi.fn();
    const target = mountMenu({ onaction });
    await tick();
    const trigger = triggerOf(target);
    trigger.click();
    await flush();

    itemsOf(target)[1]?.click();
    await flush();
    expect(onaction).toHaveBeenCalledWith('second');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });

  it('keeps one menu open at a time when another trigger is clicked', async () => {
    const first = mountMenu({ label: '첫 메뉴' });
    const second = mountMenu({ label: '둘째 메뉴' });
    await tick();
    const firstTrigger = triggerOf(first);
    const secondTrigger = triggerOf(second);

    firstTrigger.click();
    await flush();
    expect(firstTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(secondTrigger.getAttribute('aria-expanded')).toBe('false');

    secondTrigger.click();
    await flush();
    expect(firstTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(first.querySelector('[role="menu"]')).toBeNull();
    expect(secondTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(second.querySelector('[role="menu"]')).not.toBeNull();
  });

  it('supports left alignment', async () => {
    const target = mountMenu({ align: 'left' });
    await tick();
    triggerOf(target).click();
    await flush();
    expect(target.querySelector('.menu-pop')?.classList.contains('align-left')).toBe(true);
  });
});
