// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import NoteTable from './NoteTable.svelte';
import NoteTableHarness from './__fixtures__/NoteTableHarness.svelte';
import type { NoteListItem } from './model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

function makeRows(count: number): NoteListItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `note-${index}`,
    sortText: `Note ${String(index).padStart(4, '0')}`,
    subtitle: '',
    notetype: 'basic',
    notetypeName: '기본',
    deckId: 'deck-1',
    deckLabel: 'JLPT / Vocabulary',
    groupName: 'JLPT',
    tags: [],
    status: 'active',
    nextDueAt: null,
    cardStates: [0],
    suspended: false,
    leech: false,
    updatedAt: NOW,
    searchText: `note ${index}`
  }));
}

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

async function settle(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

function mountTable(rows: NoteListItem[], extra: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(NoteTable, {
      target,
      props: { rows, timezone: 'UTC', now: NOW, ...extra }
    })
  );
  return target;
}

function rect(bottom: number): DOMRect {
  return {
    bottom,
    top: bottom - 30,
    left: 0,
    right: 0,
    width: 0,
    height: 30,
    x: 0,
    y: bottom - 30,
    toJSON: () => ({})
  } as DOMRect;
}

function rowTrigger(target: HTMLElement, index: number): HTMLButtonElement {
  const trigger = target.querySelector<HTMLButtonElement>(
    `tbody tr[data-row-index="${index}"] button[aria-haspopup="menu"]`
  );
  if (!trigger) throw new Error(`row ${index} menu trigger missing`);
  return trigger;
}

describe('NoteTable virtual scroll', () => {
  it('mounts a bounded window and keeps keyboard focus on virtualized rows', async () => {
    const rows = makeRows(1000);
    const target = mountTable(rows);
    await settle();

    const rendered = () => target.querySelectorAll<HTMLElement>('tbody tr[data-note-row]');
    expect(rendered().length).toBeGreaterThan(0);
    expect(rendered().length).toBeLessThanOrEqual(20);
    expect(target.querySelector('table')?.getAttribute('aria-rowcount')).toBe('1001');

    const first = rendered()[0]!;
    expect(first.getAttribute('data-row-index')).toBe('0');
    expect(first.getAttribute('tabindex')).toBe('0');
    first.focus();
    await settle();
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle();
    expect(document.activeElement?.getAttribute('data-row-index')).toBe('1');

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true })
    );
    await settle();
    expect(document.activeElement?.getAttribute('data-row-index')).toBe('999');
    expect(target.querySelector('[data-row-index="999"]')).not.toBeNull();

    const scroller = target.querySelector<HTMLElement>('.table-wrap')!;
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    await settle();
    expect(target.querySelector('[data-row-index="999"]')).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-row-index')).toBe('999');

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
    );
    await settle();
    expect(document.activeElement?.getAttribute('data-row-index')).toBe('0');

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })
    );
    await settle();
    expect(document.activeElement?.getAttribute('data-row-index')).toBe('7');
  });

  it('opens the row menu upward only when trigger bottom plus menu height crosses the scroller bottom', async () => {
    const offsetHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(120);
    try {
      const target = mountTable(makeRows(100));
      await settle();
      const scroller = target.querySelector<HTMLElement>('.table-wrap')!;
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect(300));
      const trigger = rowTrigger(target, 0);
      const triggerRect = vi.spyOn(trigger, 'getBoundingClientRect');

      triggerRect.mockReturnValue(rect(100));
      trigger.click();
      await settle();
      expect(target.querySelector('[role="menu"]')).not.toBeNull();
      expect(trigger.closest('.row-menu')?.classList.contains('up')).toBe(false);
      expect(document.activeElement).toBe(target.querySelector('[role="menu"] [role^="menuitem"]'));
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      await settle();
      expect(target.querySelector('[role="menu"]')).toBeNull();

      offsetHeightSpy.mockReturnValue(0);
      triggerRect.mockReturnValue(rect(213));
      trigger.click();
      await settle();
      expect(trigger.closest('.row-menu')?.classList.contains('up')).toBe(true);
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
      await settle();
      expect(target.querySelector('[role="menu"]')).toBeNull();

      offsetHeightSpy.mockReturnValue(120);
      triggerRect.mockReturnValue(rect(180));
      trigger.click();
      await settle();
      expect(trigger.closest('.row-menu')?.classList.contains('up')).toBe(true);
    } finally {
      offsetHeightSpy.mockRestore();
    }
  });

  it('clears row menu up placement when the virtualized row unmounts and remounts', async () => {
    const offsetHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(120);
    try {
      const rows = makeRows(1000);
      const target = document.createElement('div');
      document.body.append(target);
      targets.push(target);
      instances.push(mount(NoteTableHarness, { target, props: { rows, now: NOW } }));
      await settle();
      const scroller = target.querySelector<HTMLElement>('.table-wrap')!;
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect(300));
      const trigger = rowTrigger(target, 0);
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(rect(280));
      trigger.click();
      await settle();
      expect(trigger.closest('.row-menu')?.classList.contains('up')).toBe(true);
      expect(target.querySelector('[role="menu"]')).not.toBeNull();

      target.querySelector<HTMLButtonElement>('[data-testid="reset-scroll-focus"]')!.click();
      await settle();
      scroller.scrollTop = 50000;
      scroller.dispatchEvent(new Event('scroll'));
      await settle();
      expect(target.querySelector('tbody tr[data-row-index="0"]')).toBeNull();
      expect(target.querySelector('[role="menu"]')).toBeNull();

      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll'));
      await settle();
      const remounted = rowTrigger(target, 0);
      expect(remounted).not.toBeNull();
      expect(remounted.closest('.row-menu')?.classList.contains('up')).toBe(false);
      expect(target.querySelector('[role="menu"]')).toBeNull();
    } finally {
      offsetHeightSpy.mockRestore();
    }
  });

  it('wires select-all and resets scroll to the top when the reset key changes', async () => {
    const onToggleAll = vi.fn();
    const rows = makeRows(1000);
    const target = mountTable(rows, {
      allSelected: false,
      someSelected: true,
      onToggleAll,
      scrollResetKey: 'a'
    });
    await settle();

    const selectAll = target.querySelector<HTMLInputElement>('input[aria-label="전체 선택"]')!;
    expect(selectAll.checked).toBe(false);
    expect(selectAll.indeterminate).toBe(true);
    selectAll.click();
    expect(onToggleAll).toHaveBeenCalledTimes(1);

    const scroller = target.querySelector<HTMLElement>('.table-wrap')!;
    scroller.scrollTop = 4000;
    scroller.dispatchEvent(new Event('scroll'));
    await settle();
    expect(scroller.scrollTop).toBe(4000);

    for (const instance of instances.splice(0)) await unmount(instance);
    const target2 = mountTable(rows, { scrollResetKey: 'b' });
    await settle();
    const scroller2 = target2.querySelector<HTMLElement>('.table-wrap')!;
    scroller2.scrollTop = 4000;
    scroller2.dispatchEvent(new Event('scroll'));
    await settle();
    expect(scroller2.scrollTop).toBe(4000);
  });
});
