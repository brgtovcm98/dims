// @vitest-environment jsdom
/**
 * P09 fields tab component: D10 add validation, referenced-field delete gate,
 * and the new-version confirmation dialog preserving template definitions.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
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

    const firstRowDelete = buttonByText(target.querySelectorAll('tbody tr')[0]!, '삭제');
    firstRowDelete.click();
    await waitFor(() => target.textContent?.includes('정렬 기준이라 삭제할 수 없습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);

    const secondRowDelete = buttonByText(target.querySelectorAll('tbody tr')[1]!, '삭제');
    secondRowDelete.click();
    await waitFor(() => target.textContent?.includes('참조하는 템플릿이 있습니다') ?? false);
    expect(target.querySelectorAll('tbody tr').length).toBe(3);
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
