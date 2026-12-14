// @vitest-environment jsdom
/**
 * P09 template tab integration: BlockTemplateEditor edits the draft definition
 * and feeds the existing validation, field-delete gate and new-version diff.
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
      front: [{ field_id: 'f1', style: 'title' }],
      back: [{ field_id: 'f2', style: 'body' }]
    },
    {
      id: 't2',
      name: '역방향',
      mode: 'blocks',
      front: [{ field_id: 'f2', style: 'body' }],
      back: [{ field_id: 'f1', style: 'body' }]
    }
  ],
  css: ''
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

function directionButton(root: ParentNode, name: string): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>('.direction-select')].find(
    (candidate) => candidate.textContent?.includes(name)
  );
  if (!button) throw new Error(`direction not found: ${name}`);
  return button;
}

async function openTemplatesTab(typeId = 'custom'): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteTypeEditor, { target, props: { typeId } }));
  await waitFor(() => target.querySelectorAll('tbody tr').length > 0);
  buttonByText(target, '카드 템플릿').click();
  await waitFor(() => target.querySelectorAll('.direction-item').length > 0);
  return target;
}

describe('NoteTypeEditor template tab integration (P09)', () => {
  it('feeds template add/reorder/content edits into the new-version confirmation and saves them', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 2);

    // Mode switch is a disabled "다음 단계" placeholder, not a live HTML editor.
    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]');
    expect(modeGroup).not.toBeNull();
    const modeButtons = [...modeGroup!.querySelectorAll('button')];
    expect(modeButtons.map((button) => button.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '블록',
      'HTML/CSS 다음 단계'
    ]);
    expect(modeButtons.every((button) => button.disabled)).toBe(true);

    buttonByText(target, '+ 방향 추가').click();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 3);
    expect(target.textContent).toContain('새 방향');

    buttonByLabel(target, '역방향 위로 이동').click();
    await waitFor(
      () =>
        [...target.querySelectorAll('.direction-select')][0]?.textContent?.includes('역방향') ??
        false
    );

    directionButton(target, '기본').click();
    await waitFor(
      () => target.querySelector('select[aria-label="Front 앞면 텍스트 스타일"]') !== null
    );
    const styleSelect = target.querySelector<HTMLSelectElement>(
      'select[aria-label="Front 앞면 텍스트 스타일"]'
    )!;
    styleSelect.value = 'secondary';
    styleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();

    buttonByText(target, '새 버전 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('템플릿 추가: 새 방향');
    expect(dialog.textContent).toContain('템플릿 순서 변경: 역방향 → 기본 → 새 방향');
    expect(dialog.textContent).toContain('템플릿 변경: 기본 (내용 변경)');
    expect(dialog.textContent).toContain('기존 노트: 1개');

    buttonByText(dialog, '새 버전 저장').click();
    await waitFor(
      async () =>
        (await runtime.db.note_type_version.where('type_id').equals('custom').count()) === 2
    );
    const type = (await runtime.db.note_type.get('custom'))!;
    const saved = (await runtime.db.note_type_version.get(type.current_version_id))!
      .definition as NoteTypeDefinition;
    expect(saved.templates.map((template) => template.name)).toEqual(['역방향', '기본', '새 방향']);
    const base = saved.templates.find((template) => template.id === 't1');
    expect(base?.mode === 'blocks' && base.front[0]?.style).toBe('secondary');
  });

  it('shows existing note card counts when deleting a template in the confirm dialog', async () => {
    const target = await openTemplatesTab();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 2);

    directionButton(target, '역방향').click();
    await waitFor(
      () =>
        (target.querySelector<HTMLInputElement>('input[aria-label="방향 이름"]')?.value ?? '') ===
        '역방향'
    );
    buttonByText(target, '삭제').click();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 1);

    buttonByText(target, '새 버전 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('템플릿 삭제: 역방향');
    expect(dialog.textContent).toContain('템플릿 "역방향" · 카드가 있는 노트 1개');
    expect(dialog.textContent).toContain('기존 노트: 1개');
  });

  it('blocks saving when a template face has no valid field (core/notetype/validate)', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 2);

    buttonByLabel(target, 'Front 앞면 제거').click();
    await waitFor(() => target.textContent?.includes('앞면') ?? false);
    await waitFor(
      () =>
        target.querySelector('.block-row') !== null && target.querySelector('.face-column') !== null
    );

    buttonByText(target, '새 버전 저장').click();
    await waitFor(
      () =>
        target.textContent?.includes('템플릿 앞면·뒷면에 유효한 필드가 하나 이상 필요합니다.') ??
        false
    );
    expect(document.querySelector('.dialog')).toBeNull();
    expect(await runtime.db.note_type_version.where('type_id').equals('custom').count()).toBe(1);
  });

  it('keeps built-in types read-only including the template mode switch', async () => {
    const target = await openTemplatesTab('basic');
    await waitFor(
      () => target.textContent?.includes('기본 유형은 복제 후 편집할 수 있습니다.') ?? false
    );
    expect(buttonByText(target, '+ 방향 추가').disabled).toBe(true);
    const nameInput = target.querySelector<HTMLInputElement>('input[aria-label="방향 이름"]')!;
    expect(nameInput.disabled).toBe(true);
    expect(buttonByText(target, '복제').disabled).toBe(true);
    expect(buttonByText(target, '삭제').disabled).toBe(true);
    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]')!;
    expect([...modeGroup.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
    expect(
      [...target.querySelectorAll('button')].some(
        (button) => button.textContent?.trim() === '새 버전 저장'
      )
    ).toBe(false);
  });

  it('blocks deleting a field referenced by a template added in the template tab', async () => {
    const target = await openTemplatesTab();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 2);

    // Add a field in the fields tab.
    buttonByText(target, '필드').click();
    await waitFor(() => target.querySelectorAll('tbody tr').length === 2);
    buttonByText(target, '+ 필드 추가').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    const nameInput = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    nameInput.value = 'Extra';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(dialog, '추가').click();
    await waitFor(() => target.querySelectorAll('tbody tr').length === 3);

    // New direction starts with sorted fields; add Extra to its front face.
    buttonByText(target, '카드 템플릿').click();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 2);
    buttonByText(target, '+ 방향 추가').click();
    await waitFor(() => target.querySelectorAll('.direction-item').length === 3);
    const extraRow = [...target.querySelectorAll<HTMLElement>('.field-row')].find((row) =>
      row.textContent?.includes('Extra')
    );
    if (!extraRow) throw new Error('Extra field row missing');
    const addButton = [...extraRow.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '앞면에 추가'
    ) as HTMLButtonElement;
    addButton.click();
    await waitFor(
      () =>
        target.querySelector('[aria-label="앞면 블록"]')?.textContent?.includes('Extra') ?? false
    );

    buttonByText(target, '필드').click();
    await waitFor(() => target.querySelectorAll('tbody tr').length === 3);
    const extraFieldRow = [...target.querySelectorAll('tbody tr')].find(
      (row) => row.querySelector<HTMLInputElement>('input[aria-label="Extra 표시 이름"]') !== null
    )!;
    buttonByText(extraFieldRow, '삭제').click();
    await waitFor(() => target.textContent?.includes('참조하는 템플릿이 있습니다') ?? false);
    expect(target.textContent).toContain('새 방향');
    expect(target.querySelectorAll('tbody tr')).toHaveLength(3);
  });
});
