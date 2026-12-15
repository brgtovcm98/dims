// @vitest-environment jsdom
/**
 * P05 unsaved-change guard: dirty navigation asks for confirmation, clean
 * navigation does not, and the panel fullscreen link uses the same dialog.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { BeforeNavigate } from '$app/navigation';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import NoteEditor from './NoteEditor.svelte';

const nav = vi.hoisted(() => ({
  beforeNavigate: null as null | ((navigation: BeforeNavigate) => void),
  goto: vi.fn(async (_url: string) => undefined)
}));

vi.mock('$app/navigation', () => ({
  beforeNavigate: (callback: (navigation: BeforeNavigate) => void) => {
    nav.beforeNavigate = callback;
  },
  goto: nav.goto
}));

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
  nav.beforeNavigate = null;
  nav.goto.mockClear();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function navigate(input: { type: 'link' | 'popstate'; href: string; delta?: number }): boolean {
  let cancelled = false;
  nav.beforeNavigate!({
    type: input.type,
    to: { url: new URL(input.href) },
    from: null,
    willUnload: false,
    cancel: () => {
      cancelled = true;
    },
    ...(input.type === 'popstate' ? { delta: input.delta ?? -1 } : {})
  } as unknown as BeforeNavigate);
  return cancelled;
}

async function seedNote(): Promise<void> {
  await getRuntime().db.note.put({
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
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
}

describe('NoteEditor unsaved-change guard (P05)', () => {
  it('confirms before internal navigation, browser back and reload only when dirty', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteEditor, { target, props: { noteId: null } }));

    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    await waitFor(() => nav.beforeNavigate !== null);

    expect(navigate({ type: 'link', href: 'http://localhost/notes' })).toBe(false);
    expect(document.querySelector('.dialog')).toBeNull();

    const cleanUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    field.value = 'unsaved front';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    expect(navigate({ type: 'link', href: 'http://localhost/notes' })).toBe(true);
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog')?.textContent).toContain('저장하지 않은 변경');
    buttonByText(document.querySelector('.dialog') as HTMLElement, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(nav.goto).not.toHaveBeenCalled();
    expect(field.value).toBe('unsaved front');

    expect(navigate({ type: 'popstate', href: 'http://localhost/notes', delta: -1 })).toBe(true);
    await waitFor(() => document.querySelector('.dialog') !== null);
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation((delta) => {
      nav.beforeNavigate!({
        type: 'popstate',
        to: { url: new URL('http://localhost/notes') },
        from: null,
        willUnload: false,
        delta,
        cancel: () => undefined
      } as unknown as BeforeNavigate);
    });
    try {
      buttonByText(document.querySelector('.dialog') as HTMLElement, '나가기').click();
      expect(historyGo).toHaveBeenCalledWith(-1);
    } finally {
      historyGo.mockRestore();
    }

    expect(navigate({ type: 'link', href: 'http://localhost/notes' })).toBe(true);
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '나가기').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenCalledWith('/notes');
  });

  it('confirms the panel fullscreen link when dirty and keeps edits on cancel', async () => {
    await seedNote();
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteEditor, { target, props: { noteId: 'note-1', mode: 'panel' } }));

    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    await waitFor(() => nav.beforeNavigate !== null);
    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    field.value = 'panel unsaved';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    const link = target.querySelector<HTMLAnchorElement>('.fullscreen-link')!;
    const first = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    expect(link.dispatchEvent(first)).toBe(false);
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog')?.textContent).toContain('저장하지 않은 변경');
    buttonByText(document.querySelector('.dialog') as HTMLElement, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(nav.goto).not.toHaveBeenCalled();
    expect(field.value).toBe('panel unsaved');

    const second = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    expect(link.dispatchEvent(second)).toBe(false);
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '나가기').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('/notes/note-1'));
  });
});
