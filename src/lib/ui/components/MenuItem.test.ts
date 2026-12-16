// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import MenuItemHarness from './__fixtures__/MenuItemHarness.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

function mountItem(props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(MenuItemHarness, { target, props }));
  return target;
}

describe('MenuItem', () => {
  it('renders a type=button button with forwarded attributes and click handler', async () => {
    const onclick = vi.fn();
    const target = mountItem({ role: 'menuitem', onclick });
    await tick();

    const button = target.querySelector('button') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.type).toBe('button');
    expect(button.classList.contains('menu-item')).toBe(true);
    expect(button.getAttribute('role')).toBe('menuitem');
    expect(button.getAttribute('aria-label')).toBe('하네스 항목');
    expect(button.disabled).toBe(false);
    expect(button.querySelector('[data-testid="item-label"]')?.textContent).toBe('항목');

    button.click();
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('renders danger, bold and disabled button variants', async () => {
    const onclick = vi.fn();
    const target = mountItem({
      role: 'menuitem',
      danger: true,
      bold: true,
      disabled: true,
      onclick
    });
    await tick();

    const button = target.querySelector('button') as HTMLButtonElement;
    expect(button.classList.contains('danger')).toBe(true);
    expect(button.classList.contains('bold')).toBe(true);
    expect(button.disabled).toBe(true);
    button.click();
    expect(onclick).not.toHaveBeenCalled();
  });

  it('renders a link variant and blocks clicks when disabled', async () => {
    const onclick = vi.fn();
    const enabled = mountItem({ href: '/study/group?name=일본어', role: 'menuitem', onclick });
    await tick();
    const link = enabled.querySelector('a') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/study/group?name=일본어');
    expect(link.getAttribute('role')).toBe('menuitem');
    expect(link.classList.contains('menu-item')).toBe(true);
    expect(link.getAttribute('aria-disabled')).toBeNull();
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
    expect(onclick).toHaveBeenCalledTimes(1);

    const disabledTarget = mountItem({
      href: '/study/group?name=일본어',
      disabled: true,
      onclick
    });
    await tick();
    const disabledLink = disabledTarget.querySelector('a') as HTMLAnchorElement;
    expect(disabledLink.classList.contains('disabled')).toBe(true);
    expect(disabledLink.getAttribute('aria-disabled')).toBe('true');
    expect(disabledLink.getAttribute('tabindex')).toBe('-1');
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    disabledLink.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onclick).toHaveBeenCalledTimes(1);
  });
});
