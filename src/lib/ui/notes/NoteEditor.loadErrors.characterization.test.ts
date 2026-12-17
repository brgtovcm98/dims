// @vitest-environment jsdom
/**
 * Characterization safety net for NoteEditor load failures (P05): missing
 * note, missing version definition and local load errors show their banner.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const db = getRuntime().db;
  await Promise.all([
    db.settings.clear(),
    db.deck.clear(),
    db.note_type.clear(),
    db.note_type_version.clear(),
    db.note.clear(),
    db.card.clear(),
    db.note_tag.clear(),
    db.review_log.clear(),
    db.review_undo.clear(),
    db.outbox.clear(),
    db.sync_state.clear()
  ]);
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function mountEditor(props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props }));
  return target;
}

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? '').replace(/\s+/g, ' ');
}

describe('NoteEditor load error characterization', () => {
  it('shows a not-found banner for a missing or deleted note', async () => {
    const target = mountEditor({ noteId: 'missing-note' });
    await waitFor(() => normalizedText(target).includes('노트를 찾을 수 없습니다.'));
    const banner = target.querySelector('[role="alert"]');
    expect(banner?.textContent).toContain('노트를 찾을 수 없습니다.');
    expect(target.querySelector('#field-front')).toBeNull();
  });

  it('shows the missing version error for a note whose version row is absent', async () => {
    const db = getRuntime().db;
    await db.note.put({
      id: 'note-broken-version',
      deck_id: 'deck-1',
      notetype: 'basic',
      version_id: 'missing-version',
      fields: { front: 'Front', back: 'Back' },
      sort_text: 'Front',
      checksum: 1,
      status: 'active',
      source: 'ui',
      source_ref: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: null,
      server_seq: 0
    });
    const target = mountEditor({ noteId: 'note-broken-version' });
    await waitFor(() =>
      normalizedText(target).includes('노트 유형 버전을 찾을 수 없습니다: missing-version')
    );
    expect(target.querySelector('[role="alert"]')).not.toBeNull();
    expect(target.querySelector('#field-front')).toBeNull();
  });

  it('shows the local load error message when loading tables fails', async () => {
    const db = getRuntime().db;
    const rawToArray = db.note_type.toArray;
    Object.defineProperty(db.note_type, 'toArray', {
      configurable: true,
      value: async () => {
        throw new Error('local load failed');
      }
    });
    try {
      const target = mountEditor({ noteId: null });
      await waitFor(() => normalizedText(target).includes('local load failed'));
      expect(target.querySelector('[role="alert"]')?.textContent).toContain('local load failed');
    } finally {
      Object.defineProperty(db.note_type, 'toArray', {
        configurable: true,
        value: rawToArray
      });
    }
  });

  it('uses the fallback load error when the failure is not an Error', async () => {
    const db = getRuntime().db;
    const rawToArray = db.note_type.toArray;
    Object.defineProperty(db.note_type, 'toArray', {
      configurable: true,
      value: async () => {
        throw 'not-an-error';
      }
    });
    try {
      const target = mountEditor({ noteId: null });
      await waitFor(() => normalizedText(target).includes('노트를 불러오지 못했습니다.'));
    } finally {
      Object.defineProperty(db.note_type, 'toArray', {
        configurable: true,
        value: rawToArray
      });
    }
  });
});
