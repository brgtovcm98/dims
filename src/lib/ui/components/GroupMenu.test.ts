// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import GroupMenu from './GroupMenu.svelte';

vi.mock('$app/paths', () => ({
  resolve: (path: string) => path.replace('/(local)', '')
}));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await tick();
}

function key(target: Element, name: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
}

function mountMenu(onrename = vi.fn()): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(GroupMenu, {
      target,
      props: {
        groupName: '일본어',
        onrename
      }
    })
  );
  return target;
}

describe('C3 GroupMenu', () => {
  it('exposes menu semantics and moves through items with the keyboard', async () => {
    const onrename = vi.fn();
    const target = mountMenu(onrename);
    await tick();
    const trigger = target.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger?.getAttribute('aria-label')).toBe('일본어 그룹 메뉴');

    trigger?.focus();
    trigger?.click();
    await flush();
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    const menu = target.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    const items = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['그룹 학습', '그룹 이름 변경']);
    expect(document.activeElement).toBe(items[0]);

    key(items[0], 'ArrowDown');
    await flush();
    expect(document.activeElement).toBe(items[1]);
    key(items[1], 'ArrowDown');
    await flush();
    expect(document.activeElement).toBe(items[0]);
    key(items[0], 'End');
    await flush();
    expect(document.activeElement).toBe(items[1]);
    key(items[1], 'Home');
    await flush();
    expect(document.activeElement).toBe(items[0]);

    key(items[0], 'Escape');
    await flush();
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    key(trigger!, 'ArrowUp');
    await flush();
    const reopened = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(reopened[1]);
    reopened[1].click();
    await flush();
    expect(onrename).toHaveBeenCalledTimes(1);
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });
});
