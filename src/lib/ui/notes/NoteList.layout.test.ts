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
