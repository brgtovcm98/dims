// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';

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

async function waitFor(predicate: () => boolean, attempts = 120): Promise<void> {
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
    id: 'note-tab',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'Tab deep link note', back: '답' },
    sort_text: 'Tab deep link note',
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
  window.history.replaceState({}, '', '/');
});

function mountAt(path: string, width: number): HTMLElement {
  setViewportWidth(width);
  window.history.replaceState({}, '', path);
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteList, { target }));
  return target;
}

function tabPressed(target: HTMLElement, id: string): string | null {
  return (
    target
      .querySelector<HTMLButtonElement>(`button[data-tab-id="${id}"]`)
      ?.getAttribute('aria-pressed') ?? null
  );
}

describe('NoteList tab deep link (E 3절, H P04)', () => {
  it.each([
    { label: 'desktop', width: 1280 },
    { label: 'phone', width: 360 }
  ])('opens the AI review tab for /notes?tab=review on $label', async ({ width }) => {
    const target = mountAt('/notes?tab=review', width);
    await waitFor(() => tabPressed(target, 'review') === 'true');
    expect(tabPressed(target, 'notes')).toBe('false');
    await waitFor(() => target.querySelector('section[aria-label="AI 검토"]') !== null);
  });

  it.each([
    { label: 'desktop', width: 1280 },
    { label: 'phone', width: 360 }
  ])('falls back to the notes tab for unknown tab values on $label', async ({ width }) => {
    const target = mountAt('/notes?tab=unknown', width);
    await waitFor(() => tabPressed(target, 'notes') === 'true');
    expect(tabPressed(target, 'review')).toBe('false');
    expect(target.querySelector('section[aria-label="AI 검토"]')).toBeNull();
  });
});
