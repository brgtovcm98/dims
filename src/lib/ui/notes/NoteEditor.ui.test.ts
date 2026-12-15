// @vitest-environment jsdom
/**
 * P05 layout structure units: formatting toolbar insertion, mobile
 * edit/preview tab keeps values, and the generated-card table comes from the
 * existing core/cardgen result.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;
const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

beforeEach(async () => {
  const runtime = getRuntime();
  const db = runtime.db;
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
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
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

describe('NoteEditor P05 structure (C7)', () => {
  it('applies toolbar bold formatting to the active field selection', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(textarea, 'hello world');
    await flush();
    textarea.focus();
    textarea.setSelectionRange(0, 5);
    const bold = target.querySelector<HTMLButtonElement>('button[aria-label="굵게"]');
    expect(bold).not.toBeNull();
    bold?.click();
    await flush();
    expect(textarea.value).toBe('**hello** world');
  });

  it('keeps entered values when switching the mobile edit/preview tabs', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(textarea, 'tab value');
    await flush();
    const previewTab = [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (button) => button.textContent?.trim() === '미리보기'
    );
    const editTab = [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (button) => button.textContent?.trim() === '편집'
    );
    expect(previewTab).toBeTruthy();
    previewTab?.click();
    await tick();
    expect(target.querySelector('.editor')?.classList.contains('mobile-preview')).toBe(true);
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('tab value');
    editTab?.click();
    await tick();
    expect(target.querySelector('.editor')?.classList.contains('mobile-preview')).toBe(false);
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('tab value');
  });

  it('renders the generated-card table with names and directions from cardgen', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'back');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        (target.querySelector('.generated-table')?.textContent ?? '').includes('앞면 → 뒷면')
    );
    const rowCells = () =>
      [...target.querySelectorAll('.generated-table tbody tr')].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => cell.textContent?.trim())
      );
    expect(rowCells()).toEqual([['카드 1', '앞면 → 뒷면', '신규']]);
    expect(target.querySelector('.generated-panel .panel-count')?.textContent).toBe('1장');

    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'reversed';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    await waitFor(
      () =>
        target.querySelector<HTMLSelectElement>('#note-type')?.value === 'reversed' &&
        target.querySelector<HTMLTextAreaElement>('#field-front') !== null &&
        target.querySelector<HTMLTextAreaElement>('#field-back') !== null
    );
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'back');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 2 &&
        (target.querySelector('.generated-table')?.textContent ?? '').includes('뒷면 → 앞면')
    );
    expect(rowCells()).toEqual([
      ['카드 1', '앞면 → 뒷면', '신규'],
      ['카드 2', '뒷면 → 앞면', '신규']
    ]);
  });
});
