// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByRole, within } from '@testing-library/dom';
import { render } from '@testing-library/svelte';
import NoteFilterSelectHarness from './__fixtures__/NoteFilterSelectHarness.svelte';

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Bravo' }
];

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function mountSelect(
  props: Partial<{
    label: string;
    initialValue: string;
    options: readonly { value: string; label: string }[];
    onchange: (value: string) => void;
  }> = {}
): { target: HTMLElement; onchange: ReturnType<typeof vi.fn> } {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  const onchange = vi.fn();
  instances.push(
    mount(NoteFilterSelectHarness, {
      target,
      props: { options, onchange, ...props }
    })
  );
  return { target, onchange };
}

async function openWithClick(target: HTMLElement): Promise<HTMLButtonElement> {
  const trigger = getByRole(target, 'combobox', { name: '태그' }) as HTMLButtonElement;
  trigger.focus();
  fireEvent.click(trigger);
  await tick();
  return trigger;
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('NoteFilterSelect combobox', () => {
  it('exposes combobox ARIA state and updates the active descendant with keyboard navigation', async () => {
    const { target } = mountSelect({ initialValue: 'b' });
    await tick();
    const trigger = getByRole(target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(trigger.getAttribute('aria-activedescendant')).toBeNull();
    expect(trigger.textContent).toContain('Beta');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await tick();
    const listbox = target.querySelector<HTMLElement>('[role="listbox"]');
    expect(listbox).not.toBeNull();
    expect(listbox?.getAttribute('aria-label')).toBe('태그');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(listbox!.id);
    const selectedOptions = [...target.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(selectedOptions.map((option) => option.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false'
    ]);
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selectedOptions[1]!.id);

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await tick();
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selectedOptions[2]!.id);
    fireEvent.keyDown(trigger, { key: 'Home' });
    await tick();
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selectedOptions[0]!.id);
    fireEvent.keyDown(trigger, { key: 'End' });
    await tick();
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selectedOptions[2]!.id);
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    await tick();
    expect(trigger.getAttribute('aria-activedescendant')).toBe(selectedOptions[1]!.id);
    expect(
      document
        .getElementById(trigger.getAttribute('aria-activedescendant')!)
        ?.classList.contains('active-option')
    ).toBe(true);
  });

  it('supports type-ahead search including repeated characters', async () => {
    const { target } = mountSelect({ initialValue: 'a' });
    await tick();
    const trigger = getByRole(target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'b' });
    await tick();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    let optionsEls = [...target.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(trigger.getAttribute('aria-activedescendant')).toBe(optionsEls[1]!.id);

    fireEvent.keyDown(trigger, { key: 'b' });
    await tick();
    optionsEls = [...target.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(trigger.getAttribute('aria-activedescendant')).toBe(optionsEls[2]!.id);
  });

  it('selects with Enter, Space, Tab and clicks while keeping clicks on the current value quiet', async () => {
    const enter = mountSelect({ initialValue: 'a' });
    await tick();
    const enterTrigger = getByRole(enter.target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    enterTrigger.focus();
    fireEvent.keyDown(enterTrigger, { key: 'ArrowDown' });
    await tick();
    fireEvent.keyDown(enterTrigger, { key: 'ArrowDown' });
    await tick();
    fireEvent.keyDown(enterTrigger, { key: 'Enter' });
    await tick();
    expect(enter.onchange).toHaveBeenCalledTimes(1);
    expect(enter.onchange).toHaveBeenCalledWith('b');
    expect(enterTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(enter.target.querySelector('[data-testid="bound-value"]')?.textContent).toBe('b');

    const space = mountSelect({ initialValue: 'a' });
    await tick();
    const spaceTrigger = getByRole(space.target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    spaceTrigger.focus();
    fireEvent.click(spaceTrigger);
    await tick();
    fireEvent.keyDown(spaceTrigger, { key: 'End' });
    await tick();
    fireEvent.keyDown(spaceTrigger, { key: ' ' });
    await tick();
    expect(space.onchange).toHaveBeenCalledWith('c');
    expect(spaceTrigger.getAttribute('aria-expanded')).toBe('false');

    const tab = mountSelect({ initialValue: 'a' });
    await tick();
    const tabTrigger = getByRole(tab.target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    tabTrigger.focus();
    fireEvent.click(tabTrigger);
    await tick();
    fireEvent.keyDown(tabTrigger, { key: 'ArrowDown' });
    await tick();
    fireEvent.keyDown(tabTrigger, { key: 'Tab' });
    await tick();
    expect(tab.onchange).toHaveBeenCalledWith('b');
    expect(tabTrigger.getAttribute('aria-expanded')).toBe('false');

    const click = mountSelect({ initialValue: 'a' });
    await tick();
    const clickTrigger = await openWithClick(click.target);
    const clickOptions = [...click.target.querySelectorAll<HTMLElement>('[role="option"]')];
    fireEvent.click(clickOptions[0]!);
    await tick();
    expect(click.onchange).not.toHaveBeenCalled();
    expect(clickTrigger.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(clickTrigger);
    await tick();
    const reopened = [...click.target.querySelectorAll<HTMLElement>('[role="option"]')];
    fireEvent.click(reopened[1]!);
    await tick();
    expect(click.onchange).toHaveBeenCalledTimes(1);
    expect(click.onchange).toHaveBeenCalledWith('b');
  });

  it('closes the list on Escape without selecting or notifying ancestors', async () => {
    const { target, onchange } = mountSelect({ initialValue: 'a' });
    await tick();
    const trigger = await openWithClick(target);
    const windowKeydown = vi.fn();
    window.addEventListener('keydown', windowKeydown);
    try {
      fireEvent.keyDown(trigger, { key: 'Escape' });
      await tick();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(onchange).not.toHaveBeenCalled();
      expect(windowKeydown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', windowKeydown);
    }
  });

  it('does not disguise a missing value as the first option as selected', async () => {
    const { target } = mountSelect({ initialValue: 'missing' });
    await tick();
    const trigger = getByRole(target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    expect(trigger.textContent?.trim()).toBe('');
    await openWithClick(target);
    expect(
      [...target.querySelectorAll<HTMLElement>('[role="option"]')].map((option) =>
        option.getAttribute('aria-selected')
      )
    ).toEqual(['false', 'false', 'false']);
    expect(target.querySelectorAll('[role="option"] .check')).toHaveLength(3);
    expect(
      [...target.querySelectorAll('[role="option"] .check')].every(
        (check) => check.textContent === ''
      )
    ).toBe(true);
  });

  it('keeps empty options closed without a dangling active descendant and clamps active when options shrink', async () => {
    const empty = mountSelect({ initialValue: 'a', options: [] });
    await tick();
    const emptyTrigger = getByRole(empty.target, 'combobox', { name: '태그' }) as HTMLButtonElement;
    expect(emptyTrigger.textContent?.trim()).toBe('');
    fireEvent.click(emptyTrigger);
    fireEvent.keyDown(emptyTrigger, { key: 'ArrowDown' });
    await tick();
    expect(emptyTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(emptyTrigger.getAttribute('aria-activedescendant')).toBeNull();
    expect(empty.target.querySelector('[role="listbox"]')).toBeNull();
    expect(
      [...empty.target.querySelectorAll<HTMLElement>('[id]')].some((element) =>
        element.id.endsWith('--1')
      )
    ).toBe(false);

    const view = render(NoteFilterSelectHarness, {
      props: { options, initialValue: 'a' }
    });
    try {
      await tick();
      const trigger = within(view.container).getByRole('combobox', {
        name: '태그'
      }) as HTMLButtonElement;
      trigger.focus();
      fireEvent.keyDown(trigger, { key: 'End' });
      await tick();
      const idsBefore = [...view.container.querySelectorAll<HTMLElement>('[role="option"]')].map(
        (option) => option.id
      );
      expect(trigger.getAttribute('aria-activedescendant')).toBe(idsBefore[2]);

      await view.rerender({ options: [options[0]!], initialValue: 'a' });
      await tick();
      await tick();
      const idsAfter = [...view.container.querySelectorAll<HTMLElement>('[role="option"]')].map(
        (option) => option.id
      );
      expect(idsAfter).toHaveLength(1);
      expect(trigger.getAttribute('aria-activedescendant')).toBe(idsAfter[0]);
      expect(trigger.getAttribute('aria-activedescendant')).not.toContain('--1');
    } finally {
      await view.unmount();
    }
  });

  it('removes resize and scroll listeners after unmount', async () => {
    const addWindow = vi.spyOn(window, 'addEventListener');
    const removeWindow = vi.spyOn(window, 'removeEventListener');
    const addDocument = vi.spyOn(document, 'addEventListener');
    const removeDocument = vi.spyOn(document, 'removeEventListener');
    const { target } = mountSelect({ initialValue: 'a' });
    await tick();
    await openWithClick(target);
    const resizeCall = addWindow.mock.calls.find(([type]) => type === 'resize');
    const scrollCall = addDocument.mock.calls.find(([type]) => type === 'scroll');
    expect(resizeCall).toBeTruthy();
    expect(scrollCall).toBeTruthy();
    expect(scrollCall?.[2]).toBe(true);

    const instance = instances.pop();
    if (!instance) throw new Error('instance missing');
    await unmount(instance);
    await tick();
    expect(removeWindow).toHaveBeenCalledWith('resize', resizeCall?.[1]);
    expect(removeDocument).toHaveBeenCalledWith('scroll', scrollCall?.[1], true);
  });
});
