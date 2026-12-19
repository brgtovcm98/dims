// @vitest-environment jsdom
/**
 * P09 fields tab component: D10 add validation, referenced-field delete gate,
 * and the new-version confirmation dialog preserving template definitions.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import type { BeforeNavigate } from '$app/navigation';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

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

import NoteTypeEditor from './NoteTypeEditor.svelte';

const NOW = 1_700_000_000_000;

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'f1', name: 'Front', kind: 'markdown', required: true },
    { id: 'f2', name: 'Back', kind: 'markdown', required: false }
  ],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    }
  ],
  css: '.custom { color: red; }'
};

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  document.body.innerHTML = '';
  nav.goto.mockClear();
});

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
    db.sync_state.clear(),
    db.schema_conflict.clear(),
    db.schema_inbox.clear()
  ]);
  await seedBuiltinData(db, NOW);
  await saveNoteTypeLocally(runtime.store, {
    typeId: 'custom',
    name: 'Words',
    definition,
    versionId: 'v1',
    parentId: null,
    now: NOW
  });
  await saveNoteLocally(runtime.store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'custom',
    versionId: 'v1',
    fields: { f1: 'apple', f2: '사과' },
    now: NOW + 1
  });
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const buttons = [...root.querySelectorAll('button')];
  const button =
    buttons.find((candidate) => candidate.textContent?.trim() === text) ??
    buttons.find((candidate) => candidate.getAttribute('aria-label') === text);
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function buttonByLabel(root: ParentNode, label: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`button not found: ${label}`);
  return button;
}

function fieldMenuTrigger(root: ParentNode, label: string): HTMLButtonElement {
  const trigger = root.querySelector<HTMLButtonElement>(
    `button[aria-haspopup="menu"][aria-label="${label}"]`
  );
  if (!trigger) throw new Error(`field menu trigger not found: ${label}`);
  return trigger;
}

async function inputValue(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
}

async function editFieldName(
  root: ParentNode,
  oldName: string,
  newName: string
): Promise<HTMLInputElement> {
  buttonByLabel(root, `${oldName} 표시 이름 편집`).click();
  await waitFor(() => root.querySelector(`input[aria-label="${oldName} 표시 이름"]`) !== null);
  const input = root.querySelector<HTMLInputElement>(`input[aria-label="${oldName} 표시 이름"]`)!;
  await inputValue(input, newName);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  return input;
}

describe('NoteTypeEditor fields (P09)', () => {
  it('validates D10 field additions and blocks deleting referenced fields', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));

    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);
    expect(target.textContent).toContain('템플릿 참조');

    buttonByText(target, '+ 필드 추가').click();
    await waitFor(() => document.querySelector('.dialog') !== null);

    const dialog = document.querySelector('.dialog') as HTMLElement;
    const nameInput = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    await inputValue(nameInput, '   ');
    buttonByText(dialog, '추가').click();
    await waitFor(() => dialog.textContent?.includes('필드 표시 이름을 입력하세요.') ?? false);

    await inputValue(nameInput, 'Front');
    buttonByText(dialog, '추가').click();
    await waitFor(() => dialog.textContent?.includes('필드 표시 이름이 중복되었습니다.') ?? false);

    await inputValue(nameInput, '예문');
    buttonByText(dialog, '추가').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    await waitFor(() => target.querySelectorAll('tbody tr').length === 3);

    fieldMenuTrigger(target, 'Front 필드 메뉴').click();
    await flush();
    const firstRowDelete = buttonByLabel(target, 'Front 삭제');
    firstRowDelete.click();
    await waitFor(() => target.textContent?.includes('정렬 기준이라 삭제할 수 없습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);

    fieldMenuTrigger(target, 'Back 필드 메뉴').click();
    await flush();
    const secondRowDelete = buttonByLabel(target, 'Back 삭제');
    secondRowDelete.click();
    await waitFor(() => target.textContent?.includes('참조하는 템플릿이 있습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);
    fieldMenuTrigger(target, '예문 필드 메뉴').click();
    await flush();
    expect(buttonByLabel(target, '예문 삭제')).toBeTruthy();
  });

  it('returns to the settings note types tab from the back button and missing-type link', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));

    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);
    nav.goto.mockClear();
    buttonByLabel(target, '노트 유형 목록으로').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenLastCalledWith('/settings?tab=types');

    await editFieldName(target, 'Front', 'Word');
    nav.goto.mockClear();
    buttonByLabel(target, '노트 유형 목록으로').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '나가기').click();
    await waitFor(() => nav.goto.mock.calls.length > 0);
    expect(nav.goto).toHaveBeenLastCalledWith('/settings?tab=types');

    const missingTarget = document.createElement('div');
    document.body.append(missingTarget);
    targets.push(missingTarget);
    instances.push(mount(NoteTypeEditor, { target: missingTarget, props: { typeId: 'missing' } }));
    await waitFor(() => missingTarget.querySelector('a.link') !== null);
    expect(missingTarget.querySelector('a.link')?.getAttribute('href')).toBe('/settings?tab=types');
  });

  it('guards dirty internal navigation and browser back with confirmation', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));

    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);
    await waitFor(() => nav.beforeNavigate !== null);

    const navigate = (input: {
      type: 'link' | 'popstate';
      href: string;
      delta?: number;
    }): boolean => {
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
    };

    // Clean state navigates without a dialog.
    expect(navigate({ type: 'link', href: 'http://localhost/notes' })).toBe(false);
    expect(document.querySelector('.dialog')).toBeNull();

    await editFieldName(target, 'Front', 'Word');

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    expect(navigate({ type: 'link', href: 'http://localhost/notes' })).toBe(true);
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog')?.textContent).toContain('저장하지 않은 변경');
    buttonByText(document.querySelector('.dialog') as HTMLElement, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(nav.goto).not.toHaveBeenCalled();

    expect(navigate({ type: 'popstate', href: 'http://localhost/note-types', delta: -1 })).toBe(
      true
    );
    await waitFor(() => document.querySelector('.dialog') !== null);
    const historyGo = vi.spyOn(window.history, 'go').mockImplementation((delta) => {
      // Simulate the SvelteKit navigation callback triggered by history.go.
      nav.beforeNavigate!({
        type: 'popstate',
        to: { url: new URL('http://localhost/note-types') },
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

  it('confirms leaving a new note type after only the name was typed', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: null } }));

    await waitFor(
      () => target.querySelector<HTMLInputElement>('input[placeholder="예: 일본어 단어"]') !== null
    );
    await waitFor(() => nav.beforeNavigate !== null);

    const navigate = (href: string): boolean => {
      let cancelled = false;
      nav.beforeNavigate!({
        type: 'link',
        to: { url: new URL(href) },
        from: null,
        willUnload: false,
        cancel: () => {
          cancelled = true;
        }
      } as unknown as BeforeNavigate);
      return cancelled;
    };

    expect(navigate('http://localhost/note-types')).toBe(false);
    expect(document.querySelector('.dialog')).toBeNull();

    const nameInput = target.querySelector<HTMLInputElement>(
      'input[placeholder="예: 일본어 단어"]'
    )!;
    await inputValue(nameInput, '일본어 단어');

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    expect(navigate('http://localhost/note-types')).toBe(true);
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog')?.textContent).toContain('저장하지 않은 변경');
    buttonByText(document.querySelector('.dialog') as HTMLElement, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(nav.goto).not.toHaveBeenCalled();

    await inputValue(nameInput, '   ');
    const cleanUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
    expect(navigate('http://localhost/note-types')).toBe(false);
  });

  it('uses store.now() for new note type timestamps', async () => {
    const runtime = getRuntime();
    const nowSpy = vi.spyOn(runtime.store, 'now').mockReturnValue(NOW);
    try {
      nav.goto.mockClear();
      const target = document.createElement('div');
      document.body.append(target);
      targets.push(target);
      instances.push(mount(NoteTypeEditor, { target }));
      await waitFor(
        () =>
          target.querySelector<HTMLInputElement>('input[placeholder="예: 일본어 단어"]') !== null
      );
      await inputValue(
        target.querySelector<HTMLInputElement>('input[placeholder="예: 일본어 단어"]')!,
        'Fresh'
      );
      buttonByText(target, '유형 만들기').click();
      await waitFor(() => nav.goto.mock.calls.length > 0);

      const created = (await runtime.db.note_type.toArray()).find((row) => row.name === 'Fresh')!;
      expect(created.created_at).toBe(NOW);
      expect(created.updated_at).toBe(NOW);
      const versions = await runtime.db.note_type_version
        .where('type_id')
        .equals(created.id)
        .toArray();
      expect(versions[0]?.created_at).toBe(NOW);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('does not create a new version when only trimmed field names are unchanged', async () => {
    const runtime = getRuntime();
    await saveNoteTypeLocally(runtime.store, {
      typeId: 'empty',
      name: 'Empty',
      definition,
      versionId: 'v1',
      parentId: null,
      now: NOW
    });
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'empty' } }));

    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);
    await editFieldName(target, 'Front', 'Front ');
    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => target.textContent?.includes('변경 사항이 없습니다') ?? false);

    expect(await runtime.db.note_type_version.where('type_id').equals('empty').count()).toBe(1);
    expect((await runtime.db.note_type.get('empty'))?.current_version_id).toBe('v1');
  });

  it('confirms a new version when notes exist, cancels safely and preserves templates', async () => {
    const runtime = getRuntime();
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));

    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);

    await editFieldName(target, 'Front', 'Word');
    fieldMenuTrigger(target, 'Word 필드 메뉴').click();
    await flush();
    buttonByLabel(target, 'Word 아래로 이동').click();
    await flush();

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    let dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('v2');
    expect(dialog.textContent).toContain('Word');
    expect(dialog.textContent).toContain('기존 노트 1개 · v1 유지');
    expect(dialog.textContent).toContain('새로 만드는 노트부터');
    expect(dialog.textContent).toContain('Words · v1 → v2');
    expect(dialog.textContent).toContain('필드 순서 변경');
    expect(dialog.querySelector('details.save-details summary')?.textContent).toBe('자세히');
    expect(dialog.querySelector('.save-stats')?.textContent).toContain('적용 범위');
    expect(dialog.querySelector('.save-stats')?.textContent).toContain('새로 만드는 노트부터');

    buttonByText(dialog, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(await runtime.db.note_type_version.where('type_id').equals('custom').count()).toBe(1);

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    dialog = document.querySelector('.dialog') as HTMLElement;
    buttonByText(dialog, '새 버전 저장').click();
    await waitFor(
      async () =>
        (await runtime.db.note_type_version.where('type_id').equals('custom').count()) === 2
    );

    const type = (await runtime.db.note_type.get('custom'))!;
    expect(type.current_version_id).not.toBe('v1');
    const next = (await runtime.db.note_type_version.get(type.current_version_id))!;
    const nextDefinition = next.definition as NoteTypeDefinition;
    expect(nextDefinition.fields.map((field) => field.name)).toEqual(['Back', 'Word']);
    expect(nextDefinition.templates).toEqual(definition.templates);
    expect(nextDefinition.css).toBe(definition.css);
    expect(next.parent_id).toBe('v1');
  });
  it('keeps the field menu as a button-driven menu, one at a time, closing on outside click and Escape', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));
    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);

    const frontTrigger = fieldMenuTrigger(target, 'Front 필드 메뉴');
    const backTrigger = fieldMenuTrigger(target, 'Back 필드 메뉴');
    expect(frontTrigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(frontTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('details.field-menu')).toBeNull();

    frontTrigger.click();
    await flush();
    expect(frontTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(target.querySelectorAll('[role="menu"]')).toHaveLength(1);

    backTrigger.click();
    await flush();
    expect(frontTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(backTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(target.querySelectorAll('[role="menu"]')).toHaveLength(1);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back 삭제');

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    await flush();
    expect(backTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(backTrigger);

    backTrigger.click();
    await flush();
    document.body.click();
    await flush();
    expect(target.querySelector('[role="menu"]')).toBeNull();
    expect(backTrigger.getAttribute('aria-expanded')).toBe('false');

    backTrigger.click();
    await flush();
    backTrigger.click();
    await flush();
    expect(target.querySelector('[role="menu"]')).toBeNull();
  });

  it('shows numbered field order, Korean format labels and reorders only through the menu', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'custom' } }));
    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);

    const headers = [...target.querySelectorAll('thead th')].map((cell) =>
      cell.textContent?.replace(/\s+/g, ' ').trim()
    );
    expect(headers).toEqual(['순서', '필드 이름', '형식', '필수 입력', '정렬 기준', '필드 메뉴']);
    const rows = [...target.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.querySelector('.order-cell')?.textContent?.trim())).toEqual([
      '1',
      '2'
    ]);
    expect(rows.map((row) => row.querySelector('.field-name')?.textContent?.trim())).toEqual([
      'Front',
      'Back'
    ]);
    const formatSelect = rows[0]!.querySelector<HTMLSelectElement>(
      'select[aria-label="Front 형식"]'
    )!;
    expect([...formatSelect.options].map((option) => option.textContent)).toEqual([
      '텍스트',
      '이미지',
      '오디오'
    ]);
    expect(formatSelect.value).toBe('markdown');
    expect(target.querySelector('button[aria-label="Front 위로 이동"]')).toBeNull();
    expect(target.textContent).not.toContain('입력 순서');

    fieldMenuTrigger(target, 'Front 필드 메뉴').click();
    await flush();
    expect(target.querySelector('button[aria-label="Front 위로 이동"]')).not.toBeNull();
    buttonByLabel(target, 'Front 아래로 이동').click();
    await flush();
    expect(
      [...target.querySelectorAll('tbody tr .field-name')].map((node) => node.textContent?.trim())
    ).toEqual(['Back', 'Front']);
    expect(
      [...target.querySelectorAll('tbody tr .order-cell')].map((node) => node.textContent?.trim())
    ).toEqual(['1', '2']);
  });
});
