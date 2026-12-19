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
import {
  saveNoteTypeLocally,
  updateNoteTypeMetadataLocally
} from '../../client/write/actions/entities.js';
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
  const buttons = [...root.querySelectorAll('button')];
  const button =
    buttons.find((candidate) => candidate.textContent?.trim() === text) ??
    buttons.find((candidate) => candidate.getAttribute('aria-label') === text);
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

function templateSelect(root: ParentNode): HTMLSelectElement {
  const select = root.querySelector<HTMLSelectElement>('select[aria-label="템플릿 선택"]');
  if (!select) throw new Error('template select not found');
  return select;
}

function templateOptionNames(root: ParentNode): string[] {
  const select = root.querySelector<HTMLSelectElement>('select[aria-label="템플릿 선택"]');
  if (!select) return [];
  return [...select.options].map((option) => option.textContent?.trim() ?? '');
}

function selectTemplate(root: ParentNode, templateId: string): void {
  const select = templateSelect(root);
  select.value = templateId;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

async function openTemplateMenu(root: ParentNode): Promise<HTMLElement> {
  const menuRoot = root.querySelector<HTMLElement>('.template-menu');
  if (!menuRoot) throw new Error('template menu missing');
  const trigger = menuRoot.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!trigger) throw new Error('template menu trigger missing');
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
  await flush();
  const menu = menuRoot.querySelector<HTMLElement>('.menu-pop');
  if (!menu) throw new Error('template menu popup missing');
  return menu;
}

function menuButton(menu: ParentNode, text: string): HTMLButtonElement {
  const button = [...menu.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.replace(/\s+/g, ' ').trim().includes(text)
  );
  if (!button) throw new Error(`menu button not found: ${text}`);
  return button;
}

async function blockMenuAction(
  root: ParentNode,
  face: 'front' | 'back',
  fieldName: string,
  actionText: string
): Promise<void> {
  const row = [...root.querySelectorAll<HTMLElement>('.block-row')].find(
    (item) => item.dataset.blockFace === face && item.textContent?.includes(fieldName)
  );
  if (!row) throw new Error(`block row not found: ${face} ${fieldName}`);
  const trigger = row.querySelector<HTMLButtonElement>('.block-menu button[aria-haspopup="menu"]');
  if (!trigger) throw new Error(`block menu missing: ${fieldName}`);
  if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
  await flush();
  const menu = row.querySelector<HTMLElement>('.block-menu .menu-pop');
  if (!menu) throw new Error(`block menu popup missing: ${fieldName}`);
  menuButton(menu, actionText).click();
  await flush();
}

async function openTemplatesTab(typeId = 'custom'): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteTypeEditor, { target, props: { typeId } }));
  await waitFor(() => target.querySelectorAll('tbody tr').length > 0);
  buttonByText(target, '카드 템플릿').click();
  await waitFor(() => templateOptionNames(target).length > 0);
  return target;
}

describe('NoteTypeEditor template tab integration (P09)', () => {
  it('feeds template add/reorder/content edits into the new-version confirmation and saves them', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => templateOptionNames(target).length === 2);

    // Custom templates can switch modes via the block | HTML/CSS controls.
    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]');
    expect(modeGroup).not.toBeNull();
    const modeButtons = [...modeGroup!.querySelectorAll('button')];
    expect(modeButtons.map((button) => button.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '블록',
      'HTML/CSS'
    ]);
    expect(modeButtons[0]!.disabled).toBe(true);
    expect(modeButtons[1]!.disabled).toBe(false);

    buttonByText(target, '+ 템플릿 추가').click();
    await waitFor(() => templateOptionNames(target).length === 3);
    expect(templateOptionNames(target)[2]).toBe('새 방향');

    selectTemplate(target, 't2');
    await waitFor(() => templateOptionNames(target)[0] === '기본');
    const menu = await openTemplateMenu(target);
    menuButton(menu, '위로 이동').click();
    await waitFor(() => templateOptionNames(target)[0] === '역방향');
    expect(templateOptionNames(target)).toEqual(['역방향', '기본', '새 방향']);

    selectTemplate(target, 't1');
    await waitFor(
      () =>
        target.querySelector<HTMLSelectElement>('select[aria-label="템플릿 선택"]')?.value === 't1'
    );
    await blockMenuAction(target, 'front', 'Front', '글자 스타일 변경');
    const frontRow = [...target.querySelectorAll<HTMLElement>('.block-row')].find(
      (row) => row.dataset.blockFace === 'front'
    )!;
    const styleMenu = frontRow.querySelector<HTMLElement>('.menu-pop')!;
    menuButton(styleMenu, '보조').click();
    await flush();

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('템플릿 추가: 새 방향');
    expect(dialog.textContent).toContain('템플릿 순서 변경: 역방향 → 기본 → 새 방향');
    expect(dialog.textContent).toContain('템플릿 변경: 기본 (내용 변경)');
    expect(dialog.textContent).toContain('기존 노트 1개 · v1 유지');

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
    await waitFor(() => templateOptionNames(target).length === 2);

    selectTemplate(target, 't2');
    await waitFor(() => templateSelect(target).value === 't2');
    const menu = await openTemplateMenu(target);
    expect((menu.querySelector('input[aria-label="방향 이름"]') as HTMLInputElement).value).toBe(
      '역방향'
    );
    menuButton(menu, '삭제').click();
    await waitFor(() => templateOptionNames(target).length === 1);

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('템플릿 삭제: 역방향');
    expect(dialog.textContent).toContain('템플릿 "역방향" · 카드가 있는 노트 1개');
    expect(dialog.textContent).toContain('기존 노트 1개 · v1 유지');
  });

  it('blocks saving when a template face has no valid field (core/notetype/validate)', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => templateOptionNames(target).length === 2);

    await blockMenuAction(target, 'front', 'Front', '블록 제거');
    await waitFor(() => target.textContent?.includes('앞면이 비었습니다.') ?? false);
    await waitFor(
      () =>
        target.querySelector('.block-row') !== null && target.querySelector('.face-column') !== null
    );

    buttonByText(target, '변경 사항 저장').click();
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
    expect(buttonByText(target, '+ 템플릿 추가').disabled).toBe(true);
    const menu = await openTemplateMenu(target);
    const nameInput = menu.querySelector<HTMLInputElement>('input[aria-label="방향 이름"]')!;
    expect(nameInput.disabled).toBe(true);
    expect(menuButton(menu, '복제').disabled).toBe(true);
    expect(menuButton(menu, '삭제').disabled).toBe(true);
    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]')!;
    expect([...modeGroup.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
    expect(
      [...target.querySelectorAll('button')].some(
        (button) => button.textContent?.trim() === '변경 사항 저장'
      )
    ).toBe(false);
  });

  it('blocks deleting a field referenced by a template added in the template tab', async () => {
    const target = await openTemplatesTab();
    await waitFor(() => templateOptionNames(target).length === 2);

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
    await waitFor(() => templateOptionNames(target).length === 2);
    buttonByText(target, '+ 템플릿 추가').click();
    await waitFor(() => templateOptionNames(target).length === 3);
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
      (row) => row.querySelector('button[aria-label="Extra 표시 이름 편집"]') !== null
    )!;
    extraFieldRow.querySelector<HTMLButtonElement>('button[aria-label="Extra 필드 메뉴"]')!.click();
    await flush();
    extraFieldRow.querySelector<HTMLButtonElement>('button[aria-label="Extra 삭제"]')!.click();
    await waitFor(() => target.textContent?.includes('참조하는 템플릿이 있습니다') ?? false);
    expect(target.textContent).toContain('새 방향');
    expect(target.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('converts blocks to HTML starter code, edits with display names, and blocks invalid HTML on save', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => templateOptionNames(target).length === 2);

    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]')!;
    const htmlButton = [...modeGroup.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'HTML/CSS'
    )!;
    expect(htmlButton.disabled).toBe(false);
    htmlButton.click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);

    const frontArea = target.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="앞면 HTML"]'
    )!;
    expect(frontArea.value).toBe('<div class="block block-title">{{Front}}</div>');
    buttonByText(target, '뒷면 HTML').click();
    await waitFor(() => target.querySelector('textarea[aria-label="뒷면 HTML"]') !== null);
    expect(
      target.querySelector<HTMLTextAreaElement>('textarea[aria-label="뒷면 HTML"]')!.value
    ).toBe('<div class="block block-body">{{Back}}</div>');
    buttonByText(target, 'CSS').click();
    await waitFor(() => target.querySelector('textarea[aria-label="유형 CSS"]') !== null);
    expect(
      target.querySelector<HTMLTextAreaElement>('textarea[aria-label="유형 CSS"]')!.value
    ).toContain('.card');

    buttonByText(target, '앞면 HTML').click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);
    const editableFront = target.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="앞면 HTML"]'
    )!;
    editableFront.value = '<div class="q">{{Front}}</div>\n{{#Back}}{{Back}}{{/Back}}';
    editableFront.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    // Invalid HTML blocks saving via core/notetype/validate.
    editableFront.value = '{{없는필드}}';
    editableFront.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => target.textContent?.includes('템플릿이 없는 필드를 참조합니다.') ?? false);
    expect(document.querySelector('.dialog')).toBeNull();
    expect(await runtime.db.note_type_version.where('type_id').equals('custom').count()).toBe(1);

    // Valid display-name HTML is serialized to stored field ids on save.
    editableFront.value = '<div class="q">{{Front}}</div>\n{{#Back}}{{Back}}{{/Back}}';
    editableFront.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('방식 변경');
    expect(dialog.textContent).toContain('내용 변경');
    buttonByText(dialog, '새 버전 저장').click();
    await waitFor(
      async () =>
        (await runtime.db.note_type_version.where('type_id').equals('custom').count()) === 2
    );

    const type = (await runtime.db.note_type.get('custom'))!;
    const saved = (await runtime.db.note_type_version.get(type.current_version_id))!
      .definition as NoteTypeDefinition;
    const converted = saved.templates.find((template) => template.id === 't1')!;
    expect(converted.mode).toBe('html');
    if (converted.mode !== 'html') throw new Error('expected html');
    expect(converted.front_html).toBe('<div class="q">{{f:f1}}</div>\n{{#f:f2}}{{f:f2}}{{/f:f2}}');
    expect(converted.back_html).toBe('<div class="block block-body">{{f:f2}}</div>');
    expect(saved.css).toContain('.card');
  });

  it('resets HTML to the block-based starter while preserving Example blocks and user CSS', async () => {
    const runtime = getRuntime();
    const resetDefinition: NoteTypeDefinition = {
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: true },
        { id: 'f3', name: 'Example', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: '기본',
          mode: 'blocks',
          front: [
            { field_id: 'f1', style: 'title' },
            { field_id: 'f3', style: 'body' }
          ],
          back: [{ field_id: 'f2', style: 'body' }]
        }
      ],
      css: ''
    };
    await saveNoteTypeLocally(runtime.store, {
      typeId: 'reset-test',
      name: 'Reset',
      definition: resetDefinition,
      versionId: 'v1',
      parentId: null,
      now: NOW
    });
    const target = await openTemplatesTab('reset-test');
    await waitFor(() => templateOptionNames(target).length === 1);

    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]')!;
    const htmlButton = [...modeGroup.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'HTML/CSS'
    )!;
    htmlButton.click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);
    const frontArea = target.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="앞면 HTML"]'
    )!;
    expect(frontArea.value).toContain('{{Example}}');
    expect(frontArea.value).toContain('block-title');

    frontArea.value = '<div>{{Front}}</div>';
    frontArea.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    buttonByText(target, 'CSS').click();
    await waitFor(() => target.querySelector('textarea[aria-label="유형 CSS"]') !== null);
    const cssArea = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="유형 CSS"]')!;
    cssArea.value = '.card { color: purple; }';
    cssArea.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    buttonByText(target, '시작 코드로 되돌리기').click();
    await flush();
    expect(cssArea.value).toBe('.card { color: purple; }');

    buttonByText(target, '앞면 HTML').click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);
    const restored = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="앞면 HTML"]')!;
    expect(restored.value).toContain('{{Example}}');
    expect(restored.value).toContain('block-title');

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(
      async () =>
        (await runtime.db.note_type_version.where('type_id').equals('reset-test').count()) === 2
    );
    const type = (await runtime.db.note_type.get('reset-test'))!;
    const saved = (await runtime.db.note_type_version.get(type.current_version_id))!
      .definition as NoteTypeDefinition;
    const template = saved.templates.find((candidate) => candidate.id === 't1')!;
    expect(template.mode).toBe('html');
    if (template.mode === 'html') {
      expect(template.front_html).toContain('{{f:f3}}');
      expect(template.front_html).toContain('block-title');
      expect(template.back_html).toContain('{{f:f2}}');
    }
    expect(saved.css).toBe('.card { color: purple; }');
  });

  it('opens archived HTML templates in read-only mode', async () => {
    const runtime = getRuntime();
    const archivedDefinition: NoteTypeDefinition = {
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 'h1',
          name: 'HTML',
          mode: 'html',
          front_html: '<div>{{f:f1}}</div>',
          back_html: '<div>{{f:f2}}</div>'
        }
      ],
      css: '.card { color: teal; }'
    };
    await saveNoteTypeLocally(runtime.store, {
      typeId: 'archived-html',
      name: 'Archived HTML',
      definition: archivedDefinition,
      versionId: 'v1',
      parentId: null,
      now: NOW
    });
    await updateNoteTypeMetadataLocally(runtime.store, {
      typeId: 'archived-html',
      archivedAt: NOW,
      now: NOW
    });
    const target = await openTemplatesTab('archived-html');
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);

    const area = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="앞면 HTML"]')!;
    expect(area.readOnly).toBe(true);
    expect(area.getAttribute('aria-readonly')).toBe('true');
    const fieldButton = target.querySelector<HTMLButtonElement>('.field-button')!;
    expect(fieldButton.disabled).toBe(true);
    expect(buttonByText(target, '시작 코드로 되돌리기').disabled).toBe(true);

    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    area.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(false);

    const before = area.value;
    area.value = '<div>changed</div>';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(target, 'CSS').click();
    await waitFor(() => target.querySelector('textarea[aria-label="유형 CSS"]') !== null);
    expect(
      target.querySelector<HTMLTextAreaElement>('textarea[aria-label="유형 CSS"]')!.readOnly
    ).toBe(true);
    buttonByText(target, '앞면 HTML').click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);
    expect(
      target.querySelector<HTMLTextAreaElement>('textarea[aria-label="앞면 HTML"]')!.value
    ).toBe(before);
  });

  it('confirms HTML to blocks conversion with discarded lines, moved fields and retained CSS', async () => {
    const runtime = getRuntime();
    const target = await openTemplatesTab();
    await waitFor(() => templateOptionNames(target).length === 2);

    const modeGroup = target.querySelector<HTMLElement>('[aria-label="템플릿 방식"]')!;
    const htmlButton = [...modeGroup.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'HTML/CSS'
    )!;
    htmlButton.click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);

    const frontArea = target.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="앞면 HTML"]'
    )!;
    frontArea.value = '<div>{{Front}}</div>\n<p>{{Back}}</p>';
    frontArea.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    const blockButton = [...modeGroup.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '블록'
    )!;
    expect(blockButton.disabled).toBe(false);
    blockButton.click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    let dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('HTML/CSS → 블록');
    expect(dialog.textContent).toContain('앞면 2줄 · 뒷면 1줄');
    expect(dialog.textContent).toContain('블록으로 옮길 필드');
    expect(dialog.textContent).toContain('2개');
    expect(dialog.textContent).toContain('삭제 범위');
    expect(dialog.textContent).toContain('앞면·뒷면 코드 3줄');
    expect(dialog.textContent).toContain('유형 CSS는 유지됩니다.');

    // Cancel keeps the HTML template and its code.
    buttonByText(dialog, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect(target.querySelector('textarea[aria-label="앞면 HTML"]')).not.toBeNull();

    blockButton.click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    dialog = document.querySelector('.dialog') as HTMLElement;
    buttonByText(dialog, '블록 방식으로 전환').click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') === null);
    await waitFor(() => target.querySelectorAll('.block-row').length === 3);

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const saveDialog = document.querySelector('.dialog') as HTMLElement;
    buttonByText(saveDialog, '새 버전 저장').click();
    await waitFor(
      async () =>
        (await runtime.db.note_type_version.where('type_id').equals('custom').count()) === 2
    );
    const type = (await runtime.db.note_type.get('custom'))!;
    const saved = (await runtime.db.note_type_version.get(type.current_version_id))!
      .definition as NoteTypeDefinition;
    const reverted = saved.templates.find((template) => template.id === 't1')!;
    expect(reverted.mode).toBe('blocks');
    if (reverted.mode !== 'blocks') throw new Error('expected blocks');
    expect(reverted.front.map((block) => `${block.field_id}:${block.style}`)).toEqual([
      'f1:body',
      'f2:body'
    ]);
    expect(reverted.back.map((block) => `${block.field_id}:${block.style}`)).toEqual(['f2:body']);
    expect(saved.css).toContain('.card');
  });
});
