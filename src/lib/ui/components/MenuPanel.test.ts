// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import MenuPanelHarness from './__fixtures__/MenuPanelHarness.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function mountPanel(props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(MenuPanelHarness, { target, props }));
  return target;
}

describe('MenuPanel', () => {
  it('renders children inside the panel and forwards classes and attributes', async () => {
    const target = mountPanel({ role: 'menu' });
    await tick();

    const panel = target.querySelector('.menu-panel') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.classList.contains('extra')).toBe(true);
    expect(panel.getAttribute('role')).toBe('menu');
    expect(panel.id).toBe('harness-menu');
    expect(panel.getAttribute('aria-label')).toBe('하네스 메뉴');
    expect(panel.getAttribute('tabindex')).toBe('-1');
    expect(panel.querySelector('[role="menuitem"]')?.textContent).toBe('첫 항목');
    expect(target.querySelector('[data-testid="child"]')?.textContent).toBe('둘째');
  });

  it('omits role when the caller does not pass one and forwards keydown', async () => {
    const onkeydown = vi.fn();
    const target = mountPanel({ onkeydown });
    await tick();

    const panel = target.querySelector('.menu-panel') as HTMLElement;
    expect(panel.hasAttribute('role')).toBe(false);
    expect(panel.className).toContain('menu-panel');
    expect(panel.classList.contains('line')).toBe(false);
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onkeydown).toHaveBeenCalledTimes(1);
  });

  it('renders the line border variant', async () => {
    const target = mountPanel({ border: 'line' });
    await tick();

    const panel = target.querySelector('.menu-panel') as HTMLElement;
    expect(panel.classList.contains('line')).toBe(true);
  });
});
