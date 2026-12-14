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

async function waitFor(predicate: () => boolean, attempts = 60): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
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
        onSelect: options.onSelect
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

function templateRow(target: HTMLElement, name: string): HTMLElement {
  const row = [...target.querySelectorAll<HTMLElement>('.direction-item')].find((item) =>
    item.textContent?.includes(name)
  );
  if (!row) throw new Error(`template row not found: ${name}`);
  return row;
}

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('BlockTemplateEditor (H P09 blocks)', () => {
  it('renders direction list, blocks, fields and CardView preview with sample values', async () => {
    const target = render();
    await waitFor(() => (target.textContent ?? '').includes('용어 예시'));

    expect(target.querySelectorAll('.direction-item')).toHaveLength(3);
    expect(target.textContent).toContain('카드 방향');
    expect((getByRole(target, 'textbox', { name: '방향 이름' }) as HTMLInputElement).value).toBe(
      '용어 → 뜻'
    );
    expect(target.textContent).toContain('이 예시 값으로 카드가 생성됩니다.');
    expect(target.querySelectorAll('.block-row')).toHaveLength(5);
    expect(target.querySelector('[aria-label="앞면 블록"]')?.textContent).toContain('용어');
    expect(target.querySelector('[aria-label="뒷면 블록"]')?.textContent).toContain('독음');
    expect(target.querySelector('.preview-pane')?.textContent).toContain('용어 예시');
    expect(target.querySelector('.preview-pane')?.textContent).toContain('뜻 예시');
  });

  it('adds/removes/reorders/styles blocks through keyboard-accessible controls and the add menu', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    const translationRow = fieldRow(target, '해석');
    const summary = translationRow.querySelector('summary');
    if (!summary) throw new Error('summary missing');
    fireEvent.click(summary);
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

    await waitFor(
      () =>
        target.querySelector<HTMLSelectElement>('select[aria-label="해석 앞면 텍스트 스타일"]') !==
        null
    );
    const styleSelect = target.querySelector<HTMLSelectElement>(
      'select[aria-label="해석 앞면 텍스트 스타일"]'
    )!;
    fireEvent.change(styleSelect, { target: { value: 'title' } });
    await waitFor(() => {
      const template = latest!.templates[0]!;
      return template.mode === 'blocks' && template.front[2]!.style === 'title';
    });

    fireEvent.click(getByRole(target, 'button', { name: '해석 앞면 위로 이동' }));
    await waitFor(() => {
      const template = latest!.templates[0]!;
      return (
        template.mode === 'blocks' &&
        template.front.map((block) => block.field_id).join(',') === 'term,translation,example'
      );
    });

    fireEvent.click(getByRole(target, 'button', { name: '해석 앞면 제거' }));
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

  it('places a palette field by drag and drop onto a face', async () => {
    let latest: NoteTypeDefinition | null = null;
    const target = render({ onLatest: (definition) => (latest = definition) });
    await waitFor(() => target.querySelectorAll('.block-row').length === 5);

    const field = target.querySelector<HTMLElement>('[aria-label="뜻 필드"]');
    const frontFace = target.querySelector<HTMLElement>('[aria-label="앞면 블록"]');
    if (!field || !frontFace) throw new Error('drag targets missing');
    const transfer = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: '',
      setData(type: string, value: string) {
        transfer.set(type, value);
      },
      getData(type: string) {
        return transfer.get(type) ?? '';
      }
    };

    fireEvent.dragStart(field, { dataTransfer });
    fireEvent.dragOver(frontFace, { dataTransfer });
    fireEvent.drop(frontFace, { dataTransfer });
    await waitFor(() => latest !== null);
    const template = latest!.templates[0]!;
    expect(template.mode === 'blocks' && template.front.map((block) => block.field_id)).toEqual([
      'term',
      'example',
      'meaning'
    ]);
  });

  it('manages directions: add, rename, duplicate, move and delete', async () => {
    let latest: NoteTypeDefinition | null = null;
    const selected: string[] = [];
    const target = render({
      onLatest: (definition) => (latest = definition),
      onSelect: (id) => selected.push(id)
    });
    await waitFor(() => target.querySelectorAll('.direction-item').length === 3);

    fireEvent.click(getByRole(target, 'button', { name: '+ 방향 추가' }));
    await waitFor(() => latest !== null && latest.templates.length === 4);
    const addedId = latest!.templates[3]!.id;
    expect(addedId).toMatch(UUID_V7_PATTERN);
    expect(selected).toContain(addedId);
    await waitFor(
      () =>
        (getByRole(target, 'textbox', { name: '방향 이름' }) as HTMLInputElement).value ===
        '새 방향'
    );

    const nameInput = getByRole(target, 'textbox', { name: '방향 이름' }) as HTMLInputElement;
    fireEvent.input(nameInput, { target: { value: '새 방향 이름' } });
    await waitFor(() => latest!.templates[3]!.name === '새 방향 이름');

    fireEvent.click(getByRole(target, 'button', { name: '복제' }));
    await waitFor(() => latest !== null && latest.templates.length === 5);
    expect(latest!.templates[4]!.name).toBe('새 방향 이름 복사');
    expect(latest!.templates[4]!.id).toMatch(UUID_V7_PATTERN);
    expect(latest!.templates[4]!.id).not.toBe(addedId);

    // Move the copied direction up one row.
    const copiedRow = templateRow(target, '새 방향 이름 복사');
    const upButton = [...copiedRow.querySelectorAll('button')].find((button) =>
      button.getAttribute('aria-label')?.includes('위로 이동')
    );
    if (!upButton) throw new Error('up button missing');
    fireEvent.click(upButton);
    await waitFor(() =>
      latest!.templates
        .map((template) => template.name)
        .join('|')
        .includes('복사|새 방향 이름')
    );

    fireEvent.click(getByRole(target, 'button', { name: '삭제' }));
    await waitFor(() => latest !== null && latest.templates.length === 4);
    expect(latest!.templates.some((template) => template.id === selected.at(-1))).toBe(true);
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
    const directionSelect = [...target.querySelectorAll('.direction-select')].find((button) =>
      button.textContent?.includes('예문 → 해석')
    );
    if (!directionSelect) throw new Error('direction not found');
    fireEvent.click(directionSelect);
    await waitFor(() =>
      (target.querySelector('.preview-pane')?.textContent ?? '').includes('생성되지 않습니다')
    );
    expect(target.querySelector('.preview-pane')?.textContent).toContain('뒷면');
  });

  it('toggles edit/preview panes for mobile and respects readonly built-ins', async () => {
    const target = render();
    await waitFor(() => (target.textContent ?? '').includes('카드 방향'));

    fireEvent.click(getByRole(target, 'button', { name: '미리보기' }));
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(true);
    expect(target.querySelector('.preview-pane')?.classList.contains('mobile-hidden')).toBe(false);
    fireEvent.click(getByRole(target, 'button', { name: '편집' }));
    await flush();
    expect(target.querySelector('.editor-pane')?.classList.contains('mobile-hidden')).toBe(false);

    let changed = false;
    const readonlyTarget = render({
      readonly: true,
      onLatest: () => {
        changed = true;
      }
    });
    await waitFor(() => (readonlyTarget.textContent ?? '').includes('기본 유형은 복제 후'));
    expect(
      (getByRole(readonlyTarget, 'button', { name: '+ 방향 추가' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (getByRole(readonlyTarget, 'textbox', { name: '방향 이름' }) as HTMLInputElement).disabled
    ).toBe(true);
    expect(
      (getByRole(readonlyTarget, 'button', { name: '복제' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (getByRole(readonlyTarget, 'button', { name: '삭제' }) as HTMLButtonElement).disabled
    ).toBe(true);
    const styleSelect = readonlyTarget.querySelector<HTMLSelectElement>(
      'select[aria-label="용어 앞면 텍스트 스타일"]'
    );
    expect(styleSelect?.disabled).toBe(true);
    fireEvent.click(getByRole(readonlyTarget, 'button', { name: '+ 방향 추가' }));
    await flush();
    expect(changed).toBe(false);
  });
});
