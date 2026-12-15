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
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function buttonByLabel(root: ParentNode, label: string): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error(`button not found: ${label}`);
  return button;
}

async function inputValue(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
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

    const firstRowDelete = buttonByLabel(target, 'Front 삭제');
    firstRowDelete.click();
    await waitFor(() => target.textContent?.includes('정렬 기준이라 삭제할 수 없습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);

    const secondRowDelete = buttonByLabel(target, 'Back 삭제');
    secondRowDelete.click();
    await waitFor(() => target.textContent?.includes('참조하는 템플릿이 있습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);
    expect(buttonByLabel(target, '예문 삭제')).toBeTruthy();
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

    const firstName = target.querySelector<HTMLInputElement>(
      'input[aria-label="Front 표시 이름"]'
    )!;
    await inputValue(firstName, 'Word');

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
      buttonByText(target, '저장').click();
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
    const firstName = target.querySelector<HTMLInputElement>(
      'input[aria-label="Front 표시 이름"]'
    )!;
    await inputValue(firstName, 'Front ');
    buttonByText(target, '새 버전 저장').click();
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

    const firstName = target.querySelector<HTMLInputElement>(
      'input[aria-label="Front 표시 이름"]'
    )!;
    await inputValue(firstName, 'Word');
    buttonByLabel(target, 'Word 아래로 이동').click();
    await flush();

    buttonByText(target, '새 버전 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    let dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('v2');
    expect(dialog.textContent).toContain('Word');
    expect(dialog.textContent).toContain('기존 노트: 1개');
    expect(dialog.textContent).toContain('필드 순서 변경');

    buttonByText(dialog, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(await runtime.db.note_type_version.where('type_id').equals('custom').count()).toBe(1);

    buttonByText(target, '새 버전 저장').click();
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
});
