// @vitest-environment jsdom
/**
 * Characterization safety net for editor lifecycle and mode differences
 * (P05, H P05): dirty propagation, close/leave confirmation, delete cancel,
 * panel/page headers and study-mode focus trap/Escape/tabs.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { BeforeNavigate } from '$app/navigation';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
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
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  nav.goto.mockClear();
  nav.beforeNavigate = null;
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
    db.sync_state.clear(),
    db.media_cache.clear(),
    db.media.clear()
  ]);
  await seedBuiltinData(db, NOW);
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
  nav.beforeNavigate = null;
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 120): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function mountEditor(props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: null, ...props } }));
  return target;
}

function typeInto(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? '').replace(/\s+/g, ' ');
}

async function seedExistingNote(id = 'note-1', notetype = 'basic', versionId = 'basic@1') {
  await saveNoteLocally(getRuntime().store, {
    id,
    deckId: 'deck-1',
    notetype,
    versionId,
    fields: { front: 'Seed front', back: 'Seed back' },
    now: NOW
  });
}

function pressEscape(): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  );
}

describe('NoteEditor lifecycle characterization', () => {
  it('propagates dirty changes and resets dirty state when the note type changes', async () => {
    const dirtyCalls: boolean[] = [];
    const target = mountEditor({ onDirtyChange: (dirty: boolean) => dirtyCalls.push(dirty) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    await waitFor(() => dirtyCalls.length > 0);
    expect(dirtyCalls[0]).toBe(false);

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'changed value');
    await waitFor(() => dirtyCalls.at(-1) === true);
    expect(target.querySelector('.dirty')?.textContent?.trim()).toBe('저장되지 않은 변경');

    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'reversed';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => typeSelect.value === 'reversed' && dirtyCalls.at(-1) === false);
    expect(target.querySelector('.dirty')).toBeNull();
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('');
  });

  it('closes clean page editors through onClose without confirmation', async () => {
    let closed = 0;
    const target = mountEditor({ onClose: () => (closed += 1) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    expect(target.querySelector('h1')?.textContent).toBe('노트 추가');
    buttonByText(target, '취소').click();
    await flush();
    expect(closed).toBe(1);
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('falls back to navigation when a clean editor has no onClose handler', async () => {
    const target = mountEditor({ noteId: null });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    buttonByText(target, '취소').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('/notes'));
  });

  it('renders panel header tabs, fullscreen link and footer actions', async () => {
    await seedExistingNote();
    let closed = 0;
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'panel',
      onClose: () => (closed += 1)
    });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    expect(target.querySelector('h1')?.textContent).toBe('노트 편집');
    expect(target.querySelector('.editor')?.classList.contains('panel')).toBe(true);
    const link = target.querySelector<HTMLAnchorElement>('.fullscreen-link');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toContain('/notes/note-1');
    expect(normalizedText(target)).toContain('전체 화면');

    const tabs = [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const previewTab = tabs.find((tab) => tab.textContent?.trim() === '미리보기')!;
    const editTab = tabs.find((tab) => tab.textContent?.trim() === '편집')!;
    previewTab.click();
    await waitFor(
      () => target.querySelector('.editor')?.classList.contains('panel-preview') === true
    );
    expect(previewTab.getAttribute('aria-selected')).toBe('true');
    editTab.click();
    await waitFor(
      () => target.querySelector('.editor')?.classList.contains('panel-preview') === false
    );

    expect(buttonByText(target, '변경 사항 저장')).toBeTruthy();
    target.querySelector<HTMLButtonElement>('button[aria-label="편집 닫기"]')!.click();
    await flush();
    expect(closed).toBe(1);
  });

  it('hides the panel fullscreen link for a new note', async () => {
    const target = mountEditor({ noteId: null, mode: 'panel' });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    expect(target.querySelector('.fullscreen-link')).toBeNull();
    expect(buttonByText(target, '노트 저장')).toBeTruthy();
  });

  it('confirms before closing dirty header cancel, keeps edits on cancel and closes on confirm', async () => {
    let closed = 0;
    const target = mountEditor({ onClose: () => (closed += 1) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(field, 'unsaved header value');
    await waitFor(() => target.querySelector('.dirty') !== null);

    buttonByText(target, '취소').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    let dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.querySelector('h2')?.textContent).toBe('저장하지 않은 변경');
    expect(normalizedText(dialog)).toContain('저장하지 않은 변경 사항이 있습니다.');
    buttonByText(dialog, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(closed).toBe(0);
    expect(field.value).toBe('unsaved header value');

    buttonByText(target, '취소').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    dialog = document.querySelector('.dialog') as HTMLElement;
    buttonByText(dialog, '나가기').click();
    await waitFor(() => closed === 1);
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('keeps the note when the delete dialog is canceled', async () => {
    await seedExistingNote();
    let deleted = 0;
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'panel',
      onDeleted: () => (deleted += 1)
    });
    await waitFor(() => buttonByTextOrNull(target, '노트 삭제') !== null);
    buttonByText(target, '노트 삭제').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog h2')?.textContent).toBe('노트를 삭제할까요?');
    buttonByText(document.querySelector('.dialog') as HTMLElement, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);

    expect(deleted).toBe(0);
    expect((await getRuntime().db.note.get('note-1'))?.deleted_at).toBeNull();
    expect(buttonByText(target, '노트 삭제').disabled).toBe(false);
  });

  it('navigates to the notes list after deleting when no onDeleted handler is supplied', async () => {
    await seedExistingNote();
    const target = mountEditor({ noteId: 'note-1', mode: 'panel' });
    await waitFor(() => buttonByTextOrNull(target, '노트 삭제') !== null);
    buttonByText(target, '노트 삭제').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '노트 삭제').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenCalledWith(expect.stringContaining('/notes'));
    expect((await getRuntime().db.note.get('note-1'))?.deleted_at).not.toBeNull();
  });

  it('shows a delete error and keeps the editor when the note row is gone', async () => {
    await seedExistingNote();
    let deleted = 0;
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'panel',
      onDeleted: () => (deleted += 1)
    });
    await waitFor(() => buttonByTextOrNull(target, '노트 삭제') !== null);
    await getRuntime().db.note.delete('note-1');
    buttonByText(target, '노트 삭제').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '노트 삭제').click();
    await waitFor(() => normalizedText(target).includes('note not found: note-1'));
    expect(deleted).toBe(0);
  });

  it('traps focus in study mode and closes on Escape when clean', async () => {
    await seedExistingNote();
    let closed = 0;
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'study',
      onClose: () => (closed += 1)
    });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
    await waitFor(() => dialog.contains(document.activeElement));

    const first = buttonByText(target, '편집');
    const last = buttonByText(target, '저장 후 돌아가기');
    last.focus();
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    expect(last.dispatchEvent(tabEvent)).toBe(false);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true
    });
    expect(first.dispatchEvent(shiftTab)).toBe(false);
    expect(document.activeElement).toBe(last);

    const outside = document.createElement('button');
    outside.textContent = 'outside';
    document.body.append(outside);
    targets.push(outside);
    outside.focus();
    const outsideTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true
    });
    expect(outside.dispatchEvent(outsideTab)).toBe(false);
    expect(document.activeElement).toBe(first);

    pressEscape();
    await waitFor(() => closed === 1);
  });

  it('asks on Escape in dirty study mode and ignores study keys while the confirm is open', async () => {
    await seedExistingNote();
    let closed = 0;
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'study',
      onClose: () => (closed += 1)
    });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(field, 'dirty study value');
    await flush();

    pressEscape();
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog h2')?.textContent).toBe('저장하지 않은 변경');
    expect(closed).toBe(0);

    pressEscape();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(closed).toBe(0);
    expect(field.value).toBe('dirty study value');

    pressEscape();
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '나가기').click();
    await waitFor(() => closed === 1);
  });

  it('switches study desktop and sheet edit/preview tabs while keeping values', async () => {
    await seedExistingNote();
    const desktop = mountEditor({ noteId: 'note-1', mode: 'study', sheet: false });
    await waitFor(() => desktop.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const desktopField = desktop.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(desktopField, 'desktop tab value');
    await flush();
    const desktopTabs = [...desktop.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const desktopPreview = desktopTabs.find((tab) => tab.textContent?.trim() === '미리보기')!;
    const desktopEdit = desktopTabs.find((tab) => tab.textContent?.trim() === '편집')!;
    desktopPreview.click();
    await waitFor(
      () => desktop.querySelector('.editor')?.classList.contains('study-preview') === true
    );
    expect(desktopPreview.getAttribute('aria-selected')).toBe('true');
    desktopEdit.click();
    await waitFor(
      () => desktop.querySelector('.editor')?.classList.contains('study-preview') === false
    );
    expect(desktopField.value).toBe('desktop tab value');
    await unmount(instances.pop()!);

    const sheet = mountEditor({ noteId: 'note-1', mode: 'study', sheet: true });
    await waitFor(() => sheet.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const sheetField = sheet.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(sheetField, 'sheet tab value');
    await flush();
    const tierTabs = [
      ...sheet.querySelectorAll<HTMLButtonElement>('.study-mobile-tabs [role="tab"]')
    ];
    const sheetPreview = tierTabs.find((tab) => tab.textContent?.trim() === '미리보기')!;
    const sheetEdit = tierTabs.find((tab) => tab.textContent?.trim() === '편집')!;
    sheetPreview.click();
    await waitFor(
      () => sheet.querySelector('.editor')?.classList.contains('study-preview') === true
    );
    sheetEdit.click();
    await waitFor(
      () => sheet.querySelector('.editor')?.classList.contains('study-preview') === false
    );
    expect(sheetField.value).toBe('sheet tab value');
  });
});

function buttonByTextOrNull(root: ParentNode, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === text
    ) ?? null
  );
}
