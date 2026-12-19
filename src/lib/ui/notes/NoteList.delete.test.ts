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

async function waitFor(predicate: () => boolean, attempts = 100): Promise<void> {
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
  await db.deck.put({
    id: 'deck-1',
    group_name: null,
    name: 'JLPT N2 어휘',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  });
  await db.note.put({
    id: 'note-del',
    deck_id: 'deck-1',
    notetype: 'reversed',
    version_id: 'reversed@1',
    fields: { front: '見直す', back: '다시 검토하다' },
    sort_text: '見直す',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 2
  });
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  nav.goto.mockClear();
});

describe('NoteList single-row delete confirmation (D04)', () => {
  it('opens the shared note delete dialog from the row menu and keeps the note on cancel', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteList, { target }));

    await waitFor(() => target.querySelector('table [data-note-row]') !== null);
    const rowMenuTrigger = target.querySelector<HTMLButtonElement>(
      'button[aria-label="見直す 더보기"]'
    )!;
    expect(rowMenuTrigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(target.querySelector('[role="menu"]')).toBeNull();
    rowMenuTrigger.click();
    await flush();
    expect(rowMenuTrigger.getAttribute('aria-expanded')).toBe('true');
    const deleteButton = [
      ...target.querySelectorAll<HTMLButtonElement>('.row-menu-pop button')
    ].find((button) => button.textContent?.trim() === '삭제');
    expect(deleteButton).toBeTruthy();
    deleteButton!.click();
    await flush();
    expect(target.querySelector('[role="menu"]')).toBeNull();

    await waitFor(() => target.querySelector('[role="dialog"]') !== null);
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.querySelector('h2')?.textContent).toBe('노트를 삭제할까요?');
    expect(dialog.querySelector('.path')?.textContent).toBe(
      'JLPT N2 어휘 / 見直す · 다시 검토하다'
    );
    const labels = [...dialog.querySelectorAll('.stat-label')].map((item) =>
      item.textContent?.trim()
    );
    const values = [...dialog.querySelectorAll('.stat-value')].map((item) =>
      item.textContent?.trim()
    );
    expect(labels).toEqual(['삭제할 노트', '삭제할 카드']);
    expect(values).toEqual(['1개', '2장']);
    expect(dialog.querySelector('.warning')?.textContent).toBe(
      '이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.'
    );
    const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (candidate) => candidate.textContent?.trim() === '노트 삭제'
    )!;
    expect(confirm.querySelector('svg')).not.toBeNull();

    [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')]
      .find((candidate) => candidate.textContent?.trim() === '취소')!
      .click();
    await waitFor(() => target.querySelector('[role="dialog"]') === null);

    const db = getRuntime().db;
    expect((await db.note.get('note-del'))?.deleted_at).toBeNull();
    expect((await db.outbox.toArray()).filter((op) => op.kind === 'delete')).toHaveLength(0);

    // Bulk delete keeps the existing selected-note confirmation.
    const checkbox = target.querySelector<HTMLInputElement>('input[aria-label="見直す 선택"]')!;
    expect(checkbox).not.toBeNull();
    checkbox.click();
    await waitFor(() => target.querySelector('.bulk') !== null);
    const bulkDelete = [...target.querySelectorAll<HTMLButtonElement>('.bulk-actions button')].find(
      (button) => button.textContent?.trim() === '삭제'
    )!;
    bulkDelete.click();
    await waitFor(() => target.querySelector('[role="dialog"]') !== null);
    const bulkDialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(bulkDialog.querySelector('h2')?.textContent).toBe('노트를 삭제할까요?');
    expect(bulkDialog.textContent).toContain('선택한 노트 1개');
    expect(bulkDialog.querySelector('.stats')).toBeNull();
  });
});
