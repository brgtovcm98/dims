// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { NOTE_LIST_PANEL_QUERY, NOTE_LIST_PHONE_QUERY } from './model.js';

const nav = vi.hoisted(() => ({
  goto: vi.fn(async (_url: string) => undefined),
  beforeNavigate: vi.fn()
}));

vi.mock('$app/navigation', () => ({
  goto: nav.goto,
  beforeNavigate: nav.beforeNavigate
}));

import NoteList from './NoteList.svelte';

const NOW = 1_700_000_000_000;
const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      let matches = false;
      const max = /^\(max-width:\s*(\d+)px\)$/.exec(query);
      if (max) matches = width <= Number(max[1]);
      const min = /^\(min-width:\s*(\d+)px\)$/.exec(query);
      if (min) matches = width >= Number(min[1]);
      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: () => false
      };
    }
  });
}

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flush();
  }
  throw new Error('condition not reached');
}

beforeAll(() => {
  setViewportWidth(1280);
});

beforeEach(async () => {
  const db = getRuntime().db;
  await Promise.all([
    db.settings.clear(),
    db.deck.clear(),
    db.note_type.clear(),
    db.note_type_version.clear(),
    db.note.clear(),
    db.card.clear(),
    db.note_tag.clear(),
    db.outbox.clear(),
    db.sync_state.clear()
  ]);
  await seedBuiltinData(db, NOW);
  await db.note.put({
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'Breakpoint note', back: '답' },
    sort_text: 'Breakpoint note',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  });
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  nav.goto.mockClear();
});

describe('NoteList desktop panel breakpoint (H P04, J 8절)', () => {
  it('shares the 768px boundary between phone cards and the desktop table panel', () => {
    expect(NOTE_LIST_PHONE_QUERY).toBe('(max-width: 767px)');
    expect(NOTE_LIST_PANEL_QUERY).toBe('(min-width: 768px)');
  });

  it.each([
    { width: 767, panel: false },
    { width: 768, panel: true },
    { width: 1023, panel: true },
    { width: 1024, panel: true }
  ])('width $width uses panel=$panel for layout and click handling', async ({ width, panel }) => {
    setViewportWidth(width);
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteList, { target }));

    await waitFor(
      () =>
        target.querySelector('table .note a') !== null ||
        target.querySelector('.card-title') !== null
    );
    const screen = target.querySelector<HTMLElement>('.notes-screen')!;
    expect(screen.classList.contains('panel-layout')).toBe(panel);

    if (panel) {
      expect(target.querySelector('table')).not.toBeNull();
      const link = target.querySelector<HTMLAnchorElement>('table .note a')!;
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      expect(link.dispatchEvent(event)).toBe(false);
      expect(event.defaultPrevented).toBe(true);
      await waitFor(() => target.querySelector('aside.panel') !== null);
    } else {
      expect(target.querySelector('table')).toBeNull();
      expect(target.querySelector('.card-list')).not.toBeNull();
      expect(screen.classList.contains('panel-layout')).toBe(false);
    }
  });
});

describe('NoteList delayed skeleton loading (H 2절, J 4절)', () => {
  it('does not flicker a skeleton when data arrives within 0.3s', async () => {
    setViewportWidth(1280);
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    let skeletonSeen = false;
    const observer = new MutationObserver(() => {
      if (target.querySelector('.skeleton')) skeletonSeen = true;
    });
    observer.observe(target, { childList: true, subtree: true });
    instances.push(mount(NoteList, { target }));

    await waitFor(() => target.querySelector('table .note a') !== null);
    await new Promise((resolve) => setTimeout(resolve, 340));
    observer.disconnect();

    expect(skeletonSeen).toBe(false);
    expect(target.textContent).not.toContain('불러오는 중');
  });

  it('select-all selects every filtered note, not only the virtualized rows', async () => {
    setViewportWidth(1280);
    const db = getRuntime().db;
    for (let index = 0; index < 29; index += 1) {
      await db.note.put({
        id: `bulk-note-${index}`,
        deck_id: 'deck-1',
        notetype: 'basic',
        version_id: 'basic@1',
        fields: { front: `Bulk note ${String(index).padStart(2, '0')}`, back: '답' },
        sort_text: `Bulk note ${String(index).padStart(2, '0')}`,
        checksum: 100 + index,
        status: 'active',
        source: 'ui',
        source_ref: null,
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: null,
        server_seq: 100 + index
      });
    }
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteList, { target }));

    await waitFor(
      () => target.querySelector('table[aria-label="노트 목록"] [data-note-row]') !== null
    );
    await waitFor(() => target.querySelector('p.count')?.textContent === '30 / 30개');
    const renderedRows = target.querySelectorAll('table[aria-label="노트 목록"] [data-note-row]');
    expect(renderedRows.length).toBeLessThan(30);

    const selectAll = target.querySelector<HTMLInputElement>('input[aria-label="전체 선택"]')!;
    selectAll.click();
    await flush();
    expect(target.querySelector('.bulk strong')?.textContent).toBe('30개 선택됨');

    selectAll.click();
    await flush();
    expect(target.querySelector('.bulk')).toBeNull();
  });

  it('shows a skeleton after 0.3s while data is still loading', async () => {
    setViewportWidth(1280);
    const db = getRuntime().db;
    const rawOriginal = db.note_type.toArray;
    const original = rawOriginal.bind(db.note_type);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(db.note_type, 'toArray', {
      configurable: true,
      value: async () => {
        await gate;
        return original();
      }
    });

    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    try {
      instances.push(mount(NoteList, { target }));
      await flush();
      expect(target.querySelector('.skeleton')).toBeNull();
      expect(target.textContent).not.toContain('불러오는 중');

      await new Promise((resolve) => setTimeout(resolve, 320));
      await flush();
      expect(target.querySelector('.list-skeleton .skeleton')).not.toBeNull();

      release();
      await waitFor(() => target.querySelector('table .note a') !== null);
      expect(target.querySelector('.list-skeleton')).toBeNull();
    } finally {
      Object.defineProperty(db.note_type, 'toArray', {
        configurable: true,
        value: rawOriginal
      });
    }
  });
});
