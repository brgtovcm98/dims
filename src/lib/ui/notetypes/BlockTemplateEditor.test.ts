// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByRole } from '@testing-library/dom';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import BlockTemplateEditorHarness from './__fixtures__/BlockTemplateEditorHarness.svelte';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

function fixture(): NoteTypeDefinition {
  return {
    fields: [
      { id: 'term', name: '용어', kind: 'markdown', required: true },
      { id: 'reading', name: '독음', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
      { id: 'example', name: '예문', kind: 'markdown', required: false },
      { id: 'translation', name: '해석', kind: 'markdown', required: false }
    ],
    sort_field_id: 'term',
    templates: [
      {
        id: 't1',
        name: '용어 → 뜻',
        mode: 'blocks',
        front: [
          { field_id: 'term', style: 'title' },
          { field_id: 'example', style: 'body' }
        ],
        back: [
          { field_id: 'reading', style: 'body' },
          { field_id: 'meaning', style: 'body' },
          { field_id: 'translation', style: 'secondary' }
        ]
      },
      {
        id: 't2',
        name: '뜻 → 용어',
        mode: 'blocks',
        front: [{ field_id: 'meaning', style: 'body' }],
        back: [
          { field_id: 'term', style: 'title' },
          { field_id: 'reading', style: 'body' }
        ]
      },
      {
        id: 't3',
        name: '예문 → 해석',
        mode: 'blocks',
        front: [{ field_id: 'example', style: 'body' }],
        back: [{ field_id: 'translation', style: 'body' }]
      }
    ],
    css: ''
  };
}

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 60): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

function render(
  options: {
    initial?: NoteTypeDefinition;
    readonly?: boolean;
    sampleValues?: Record<string, string>;
    onLatest?: (definition: NoteTypeDefinition) => void;
    onSelect?: (templateId: string) => void;
    externalSwap?: { show: NoteTypeDefinition; hide: NoteTypeDefinition };
  } = {}
): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(BlockTemplateEditorHarness, {
      target,
      props: {
        initial: options.initial ?? fixture(),
        readonly: options.readonly ?? false,
        sampleValues: options.sampleValues,
        onLatest: options.onLatest,
        onSelect: options.onSelect,
        externalSwap: options.externalSwap
      }
    })
  );
  return target;
}

function fieldRow(target: HTMLElement, name: string): HTMLElement {
  const row = [...target.querySelectorAll<HTMLElement>('.field-row')].find((item) =>
    item.textContent?.includes(name)
  );
  if (!row) throw new Error(`field row not found: ${name}`);
  return row;
}

function templateSelect(target: HTMLElement): HTMLSelectElement {
  const select = target.querySelector<HTMLSelectElement>('select[aria-label="템플릿 선택"]');
  if (!select) throw new Error('template select missing');
  return select;
}

function selectTemplate(target: HTMLElement, templateId: string): void {
  const select = templateSelect(target);
  select.value = templateId;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

async function openTemplateMenu(target: HTMLElement): Promise<HTMLElement> {
  const root = target.querySelector<HTMLElement>('.template-menu');
  if (!root) throw new Error('template menu missing');
  const trigger = root.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!trigger) throw new Error('template menu trigger missing');
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  await flush();
  const menu = root.querySelector<HTMLElement>('.menu-pop');
  if (!menu) throw new Error('template menu popup missing');
  return menu;
}

function menuButton(menu: HTMLElement, text: string): HTMLButtonElement {
  const button = [...menu.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.replace(/\s+/g, ' ').trim().includes(text)
  );
  if (!button) throw new Error(`menu button not found: ${text}`);
  return button;
}

function blockRow(target: HTMLElement, face: 'front' | 'back', fieldName: string): HTMLElement {
  const rows = [...target.querySelectorAll<HTMLElement>('.block-row')];
  const row = rows.find(
    (item) => item.dataset.blockFace === face && item.textContent?.includes(fieldName)
  );
  if (!row) throw new Error(`block row not found: ${face} ${fieldName}`);
  return row;
}

async function openBlockMenu(
  target: HTMLElement,
  face: 'front' | 'back',
  fieldName: string
): Promise<HTMLElement> {
  const row = blockRow(target, face, fieldName);
  const trigger = row.querySelector<HTMLButtonElement>('.block-menu button[aria-haspopup="menu"]');
  if (!trigger) throw new Error(`block menu missing: ${fieldName}`);
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
  await flush();
  const menu = row.querySelector<HTMLElement>('.block-menu .menu-pop');
  if (!menu) throw new Error(`block menu popup missing: ${fieldName}`);
  return menu;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('BlockTemplateEditor (H P09 blocks)', () => {
  it('renders template select, 3-column blocks, fields and single-face CardView preview', async () => {
    const target = render();
    await waitFor(() => (target.textContent ?? '').includes('용어 예시'));

    expect(templateSelect(target).options).toHaveLength(3);
    expect(templateSelect(target).selectedOptions[0]?.textContent?.trim()).toBe('용어 → 뜻');
    expect(target.querySelectorAll('.block-row')).toHaveLength(5);
    expect(target.querySelectorAll('.field-row')).toHaveLength(5);
    expect(target.querySelector('[aria-label="앞면 블록"]')?.textContent).toContain('용어');
    expect(target.querySelector('[aria-label="뒷면 블록"]')?.textContent).toContain('독음');
    const previewPane = target.querySelector<HTMLElement>('.preview-pane')!;
    expect(previewPane.textContent).toContain('카드 미리보기');
    expect(previewPane.textContent).toContain('1 / 3');
    expect(previewPane.textContent).toContain('이 예시 값으로 카드가 생성됩니다.');
    expect(previewPane.textContent).toContain('용어 예시');
    expect(previewPane.textContent).not.toContain('독음 예시');
    expect(target.querySelectorAll('.preview-pane .card-host')).toHaveLength(1);

    const faceToggle = getByRole(target, 'group', { name: '미리보기 면 전환' });
    expect(
      (faceToggle.querySelector('button[aria-pressed="true"]') as HTMLButtonElement).textContent
    ).toBe('앞면');
    fireEvent.click(getByRole(faceToggle, 'button', { name: '뒷면' }));
    await waitFor(() =>
      (target.querySelector('.preview-pane')?.textContent ?? '').includes('독음 예시')
    );
    expect(target.querySelector('.preview-pane')?.textContent).toContain('뜻 예시');
    expect(templateSelect(target).querySelectorAll('option')).toHaveLength(3);
  });

  it('adds/removes/reorders/styles blocks through the field buttons and block menu', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    const translationRow = fieldRow(target, '해석');
    const addFront = [...translationRow.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '앞면에 추가'
    ) as HTMLButtonElement;
    expect(addFront.disabled).toBe(false);
    fireEvent.click(addFront);
    await waitFor(() => latest !== null);
    expect(latest!.templates[0]!.mode === 'blocks' && latest!.templates[0]!.front).toEqual([
      { field_id: 'term', style: 'title' },
      { field_id: 'example', style: 'body' },
      { field_id: 'translation', style: 'body' }
    ]);
    expect(
      [...fieldRow(target, '해석').querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === '앞면에 추가'
      )?.disabled
    ).toBe(true);

    let menu = await openBlockMenu(target, 'front', '해석');
    fireEvent.click(menuButton(menu, '글자 스타일 변경'));
    await flush();
    menu = blockRow(target, 'front', '해석').querySelector<HTMLElement>('.menu-pop')!;
    const titleOption = getByRole(menu, 'menuitemradio', { name: /제목/ });
    fireEvent.click(titleOption);
    await waitFor(() => {
      const template = latest!.templates[0]!;
      return template.mode === 'blocks' && template.front[2]!.style === 'title';
    });
    expect(target.querySelector('.block-row[data-block-face="front"]')?.textContent).toContain(
      '용어'
    );

    menu = await openBlockMenu(target, 'front', '해석');
    fireEvent.click(menuButton(menu, '위로 이동'));
    await waitFor(() => {
      const template = latest!.templates[0]!;
      return (
        template.mode === 'blocks' &&
        template.front.map((block) => block.field_id).join(',') === 'term,translation,example'
      );
    });

    menu = await openBlockMenu(target, 'front', '해석');
    fireEvent.click(menuButton(menu, '블록 제거'));
    await waitFor(() => {
      const template = latest!.templates[0]!;
      return (
        template.mode === 'blocks' &&
        template.front.map((block) => block.field_id).join(',') === 'term,example'
      );
    });
    const original = fixture().templates[0]!;
    expect(original.mode === 'blocks' && original.front).toHaveLength(2);
  });

  it('places palette fields with explicit front/back buttons without drag handlers', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    const meaningRow = fieldRow(target, '뜻');
    const frontButton = [...meaningRow.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '앞면에 추가'
    ) as HTMLButtonElement;
    fireEvent.click(frontButton);
    await waitFor(() => latest !== null);
    let template = latest!.templates[0]!;
    expect(template.mode === 'blocks' && template.front.map((block) => block.field_id)).toEqual([
      'term',
      'example',
      'meaning'
    ]);

    const backButton = [...fieldRow(target, '뜻').querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '뒷면에 추가'
    ) as HTMLButtonElement;
    fireEvent.click(backButton);
    await waitFor(() => {
      template = latest!.templates[0]!;
      return (
        template.mode === 'blocks' && template.back.some((block) => block.field_id === 'meaning')
      );
    });
    expect(target.querySelector('[draggable="true"]')).toBeNull();
    expect(target.querySelector('.block-row')?.getAttribute('draggable')).toBeNull();
  });

  it('manages templates from the toolbar select and template menu: add, rename, duplicate, move and delete', async () => {
    let latest: NoteTypeDefinition | null = null;
    const selected: string[] = [];
    const target = render({
      onLatest: (definition) => (latest = definition),
      onSelect: (id) => selected.push(id)
    });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    selectTemplate(target, 't2');
    await waitFor(() => selected.at(-1) === 't2');
    expect(templateSelect(target).value).toBe('t2');

    fireEvent.click(getByRole(target, 'button', { name: '+ 템플릿 추가' }));
    await waitFor(() => latest !== null && latest.templates.length === 4);
    const addedId = latest!.templates[3]!.id;
    expect(addedId).toMatch(UUID_V7_PATTERN);
    expect(selected).toContain(addedId);
    expect(templateSelect(target).value).toBe(addedId);

    let menu = await openTemplateMenu(target);
    const nameInput = getByRole(menu, 'textbox', { name: '방향 이름' }) as HTMLInputElement;
    expect(nameInput.value).toBe('새 방향');
    fireEvent.input(nameInput, { target: { value: '새 방향 이름' } });
    await waitFor(() => latest!.templates[3]!.name === '새 방향 이름');

    fireEvent.click(menuButton(menu, '복제'));
    await waitFor(() => latest !== null && latest.templates.length === 5);
    expect(latest!.templates[4]!.name).toBe('새 방향 이름 복사');
    expect(latest!.templates[4]!.id).toMatch(UUID_V7_PATTERN);
    expect(latest!.templates[4]!.id).not.toBe(addedId);

    // Move the copied template up one row.
    menu = await openTemplateMenu(target);
    fireEvent.click(menuButton(menu, '위로 이동'));
    await waitFor(() =>
      latest!.templates
        .map((template) => template.name)
        .join('|')
        .includes('복사|새 방향 이름')
    );

    menu = await openTemplateMenu(target);
    fireEvent.click(menuButton(menu, '삭제'));
    await waitFor(() => latest !== null && latest.templates.length === 4);
    expect(latest!.templates.some((template) => template.id === selected.at(-1))).toBe(true);
  });

  it('clears block style submenu state when the row menu unmounts externally while the submenu is open', async () => {
    const show = fixture();
    const hide: NoteTypeDefinition = {
      ...show,
      templates: show.templates.map((template, index) =>
        index === 0
          ? {
              id: template.id,
              name: template.name,
              mode: 'html',
              front_html: '<div>{{용어}}</div>',
              back_html: '<div>{{뜻}}</div>'
            }
          : template
      )
    };
    const target = render({ externalSwap: { show, hide } });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    let menu = await openBlockMenu(target, 'front', '용어');
    fireEvent.click(menuButton(menu, '글자 스타일 변경'));
    await flush();
    expect(blockRow(target, 'front', '용어').querySelector('.menu-heading')?.textContent).toBe(
      '글자 스타일 변경'
    );

    const swap = target.querySelector<HTMLButtonElement>('button[data-testid="external-swap"]')!;
    swap.click();
    await flush();
    expect(target.querySelectorAll('.block-row')).toHaveLength(0);

    swap.click();
    await flush();
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);
    menu = await openBlockMenu(target, 'front', '용어');
    expect(menu.querySelector('.menu-heading')).toBeNull();
    expect(menuButton(menu, 'T 글자 스타일 변경')).toBeTruthy();
  });

  it('shows the H 9-13 preview warning when only one direction loses its face', async () => {
    const target = render({
      sampleValues: {
        term: '용어',
        reading: '독음',
        meaning: '뜻',
        example: '예문',
        translation: ''
      }
    });
    await waitFor(() => (target.textContent ?? '').includes('예문 → 해석'));
    selectTemplate(target, 't3');
    await waitFor(() =>
      (target.querySelector('.preview-pane')?.textContent ?? '').includes('생성되지 않습니다')
    );
    expect(target.querySelector('.preview-pane')?.textContent).toContain('뒷면');
    expect(target.querySelector('.preview-index')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '3 / 3'
    );
  });

  it('toggles edit/preview panes for mobile and respects readonly built-ins', async () => {
    const target = render();
    await waitFor(() => (target.textContent ?? '').includes('카드 미리보기'));

    fireEvent.click(getByRole(target, 'button', { name: '미리보기' }));
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(true);
    expect(target.querySelector('.palette-pane')?.classList.contains('mobile-hidden')).toBe(true);
    expect(target.querySelector('.preview-pane')?.classList.contains('mobile-hidden')).toBe(false);
    fireEvent.click(getByRole(target, 'button', { name: '편집' }));
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(false);
    expect(target.querySelector('.palette-pane')?.classList.contains('mobile-hidden')).toBe(false);

    let changed = false;
    const readonlyTarget = render({
      readonly: true,
      onLatest: () => {
        changed = true;
      }
    });
    await waitFor(() => (readonlyTarget.textContent ?? '').includes('기본 유형은 복제 후'));
    expect(templateSelect(readonlyTarget).disabled).toBe(true);
    expect(
      (getByRole(readonlyTarget, 'button', { name: '+ 템플릿 추가' }) as HTMLButtonElement).disabled
    ).toBe(true);
    const menu = await openTemplateMenu(readonlyTarget);
    expect((getByRole(menu, 'textbox', { name: '방향 이름' }) as HTMLInputElement).disabled).toBe(
      true
    );
    expect(menuButton(menu, '복제').disabled).toBe(true);
    expect(menuButton(menu, '삭제').disabled).toBe(true);
    const addButtons = [
      ...readonlyTarget.querySelectorAll<HTMLButtonElement>('.field-add-actions button')
    ];
    expect(addButtons.length).toBeGreaterThan(0);
    expect(addButtons.every((button) => button.disabled)).toBe(true);
    fireEvent.click(getByRole(readonlyTarget, 'button', { name: '+ 템플릿 추가' }));
    await flush();
    expect(changed).toBe(false);
  });

  it('moves a block to the other face through the menu, restores focus and announces the order', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    let menu = await openBlockMenu(target, 'front', '용어');
    const moveButton = menuButton(menu, '뒷면으로 옮기기');
    expect(moveButton.disabled).toBe(false);
    fireEvent.click(moveButton);

    await waitFor(() => {
      const template = latest?.templates[0];
      return (
        template?.mode === 'blocks' && template.back.some((block) => block.field_id === 'term')
      );
    });
    await waitFor(() =>
      (document.activeElement?.getAttribute('aria-label') ?? '').includes('용어 뒷면 블록 메뉴')
    );
    const live = target.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('뒷면 4번째로 이동');

    menu = await openBlockMenu(target, 'back', '용어');
    fireEvent.click(menuButton(menu, '앞면으로 옮기기'));
    await waitFor(() => {
      const template = latest?.templates[0];
      return (
        template?.mode === 'blocks' &&
        template.front.map((block) => block.field_id).join(',') === 'example,term'
      );
    });
    await waitFor(() =>
      (document.activeElement?.getAttribute('aria-label') ?? '').includes('용어 앞면 블록 메뉴')
    );
    expect(live?.textContent).toBe('앞면 2번째로 이동');
  });

  it('shows empty face warnings while editing (empty faces are allowed mid-edit)', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    for (const name of ['용어', '예문']) {
      const menu = await openBlockMenu(target, 'front', name);
      fireEvent.click(menuButton(menu, '블록 제거'));
      await waitFor(() => latest !== null && latest.templates[0]!.mode === 'blocks');
    }
    await waitFor(() => target.textContent?.includes('앞면이 비었습니다.') ?? false);

    for (const name of ['독음', '뜻', '해석']) {
      const menu = await openBlockMenu(target, 'back', name);
      fireEvent.click(menuButton(menu, '블록 제거'));
      await waitFor(() => latest !== null && latest.templates[0]!.mode === 'blocks');
    }
    await waitFor(() => target.textContent?.includes('뒷면이 비었습니다.') ?? false);
    expect(target.textContent).toContain('앞면이 비었습니다.');
  });

  it('emits zero onChange calls from every readonly control', async () => {
    let changes = 0;
    const target = render({
      readonly: true,
      onLatest: () => {
        changes += 1;
      }
    });
    await waitFor(() => (target.textContent ?? '').includes('기본 유형은 복제 후'));

    const buttons = [...target.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }

    const readonlyMenu = await openTemplateMenu(target);
    const nameInput = readonlyMenu.querySelector<HTMLInputElement>(
      'input[aria-label="방향 이름"]'
    )!;
    expect(nameInput.disabled).toBe(true);
    nameInput.value = '바뀐 이름';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));

    const select = templateSelect(target);
    select.value = 't2';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    await flush();
    expect(changes).toBe(0);
    expect(nameInput.disabled).toBe(true);
    expect(select.disabled).toBe(true);
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('.field-add-actions button')].every(
        (button) => button.disabled
      )
    ).toBe(true);
  });
});
