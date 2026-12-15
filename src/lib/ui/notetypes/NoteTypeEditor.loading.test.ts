// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';

vi.mock('$app/navigation', () => ({
  beforeNavigate: vi.fn(),
  goto: vi.fn(async () => undefined)
}));

import NoteTypeEditor from './NoteTypeEditor.svelte';

const NOW = 1_700_000_000_000;
const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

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
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await flush();
  }
  throw new Error('condition not reached');
}

describe('NoteTypeEditor delayed skeleton loading (H 2절, J 4절)', () => {
  it('does not flicker a skeleton when data arrives within 0.3s', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    let skeletonSeen = false;
    const observer = new MutationObserver(() => {
      if (target.querySelector('.skeleton')) skeletonSeen = true;
    });
    observer.observe(target, { childList: true, subtree: true });
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'basic' } }));

    await waitFor(() => target.querySelector('section.fields-panel') !== null);
    await new Promise((resolve) => setTimeout(resolve, 340));
    observer.disconnect();

    expect(skeletonSeen).toBe(false);
    expect(target.textContent).not.toContain('불러오는 중');
  });

  it('shows a skeleton after 0.3s while data is still loading', async () => {
    const db = getRuntime().db;
    const rawOriginal = db.note_type.get;
    const original = rawOriginal.bind(db.note_type);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(db.note_type, 'get', {
      configurable: true,
      value: async (key: string) => {
        await gate;
        return original(key);
      }
    });

    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    try {
      instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'basic' } }));
      await flush();
      expect(target.querySelector('.skeleton')).toBeNull();
      expect(target.textContent).not.toContain('불러오는 중');

      await new Promise((resolve) => setTimeout(resolve, 320));
      await flush();
      expect(target.querySelector('.editor-loading-skeleton .skeleton')).not.toBeNull();

      release();
      await waitFor(() => target.querySelector('section.fields-panel') !== null);
      expect(target.querySelector('.editor-loading-skeleton')).toBeNull();
    } finally {
      Object.defineProperty(db.note_type, 'get', {
        configurable: true,
        value: rawOriginal
      });
    }
  });
});
