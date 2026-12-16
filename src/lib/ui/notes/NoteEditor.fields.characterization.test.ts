// @vitest-environment jsdom
/**
 * Characterization safety net for field editing helpers wired through the
 * toolbar (P05, D 3~4절): markdown formatting, cloze insertion and active
 * field targeting.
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

function mountEditor(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: null } }));
  return target;
}

function typeInto(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('NoteEditor field editing characterization', () => {
  it('applies italic and code formatting and inserts markers at an empty selection', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;

    typeInto(textarea, 'hello world');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(0, 5);
    target.querySelector<HTMLButtonElement>('button[aria-label="기울임"]')!.click();
    await waitFor(() => textarea.value === '*hello* world');
    await waitFor(() => textarea.selectionStart === 7 && textarea.selectionEnd === 7);

    typeInto(textarea, 'hello world');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(6, 11);
    target.querySelector<HTMLButtonElement>('button[aria-label="코드"]')!.click();
    await waitFor(() => textarea.value === 'hello `world`');
    await waitFor(() => textarea.selectionStart === 13 && textarea.selectionEnd === 13);

    typeInto(textarea, 'abc');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(1, 1);
    target.querySelector<HTMLButtonElement>('button[aria-label="굵게"]')!.click();
    await waitFor(() => textarea.value === 'a****bc');
    await waitFor(() => textarea.selectionStart === 3 && textarea.selectionEnd === 3);
  });

  it('wraps the cloze selection and inserts the next ordinal with a default answer', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'cloze';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-text') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-text')!;
    const clozeButton = target.querySelector<HTMLButtonElement>('.cloze-btn')!;
    expect(clozeButton).not.toBeNull();

    typeInto(textarea, 'alpha beta');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(0, 5);
    clozeButton.click();
    await waitFor(() => textarea.value === '{{c1::alpha}} beta');
    await waitFor(() => textarea.selectionStart === 13 && textarea.selectionEnd === 13);

    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    clozeButton.click();
    await waitFor(() => textarea.value === '{{c1::alpha}} beta{{c2::정답}}');
  });

  it('targets the focused markdown field for toolbar formatting', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-back') !== null);
    const front = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    const back = target.querySelector<HTMLTextAreaElement>('#field-back')!;

    typeInto(back, 'alpha beta');
    await flush();
    back.focus();
    back.setSelectionRange(0, 5);
    target.querySelector<HTMLButtonElement>('button[aria-label="굵게"]')!.click();
    await waitFor(() => back.value === '**alpha** beta');
    expect(front.value).toBe('');
  });
});
