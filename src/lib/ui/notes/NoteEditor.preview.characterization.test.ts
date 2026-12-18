// @vitest-environment jsdom
/**
 * Characterization safety net for live preview, card direction labels,
 * preview navigation and card status summaries (P05, H P05, J 4절).
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const CUSTOM_ID = '00000000-0000-7000-8000-000000000092';

const customDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'q', name: '질문', kind: 'markdown', required: true },
    { id: 'a', name: '답', kind: 'markdown', required: true }
  ],
  sort_field_id: 'q',
  templates: [
    {
      id: 't1',
      name: '질문 → 답',
      mode: 'blocks',
      front: [{ field_id: 'q', style: 'body' }],
      back: [{ field_id: 'a', style: 'body' }]
    },
    {
      id: 't2',
      name: '답 → 질문',
      mode: 'blocks',
      front: [{ field_id: 'a', style: 'body' }],
      back: [{ field_id: 'q', style: 'body' }]
    }
  ],
  css: ''
};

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
    db.sync_state.clear(),
    db.media_cache.clear(),
    db.media.clear(),
    db.schema_conflict.clear(),
    db.schema_inbox.clear()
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

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? '').replace(/\s+/g, ' ');
}

function directionCells(target: HTMLElement): string[] {
  return [...target.querySelectorAll('.generated-table tbody tr .gc-dir')].map(
    (cell) => cell.textContent?.trim() ?? ''
  );
}

describe('NoteEditor preview characterization', () => {
  it('labels cloze directions and steps through multiple generated cards', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'cloze';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-text') !== null);

    typeInto(
      target.querySelector<HTMLTextAreaElement>('#field-text')!,
      '{{c1::one}} and {{c2::two}}'
    );
    await waitFor(() => target.querySelectorAll('.generated-table tbody tr').length === 2);
    expect(directionCells(target)).toEqual(['빈칸 c1', '빈칸 c2']);
    expect(target.querySelector('.panel-count')?.textContent).toBe('2장');

    const navText = () =>
      target.querySelector('.preview-nav span')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(navText()).toBe('1 / 2');
    expect(target.querySelector('select[aria-label="템플릿 방향"]')).toBeNull();
    const previous = target.querySelector<HTMLButtonElement>('button[aria-label="이전 카드"]')!;
    const next = target.querySelector<HTMLButtonElement>('button[aria-label="다음 카드"]')!;
    expect(previous.disabled).toBe(false);
    expect(next.disabled).toBe(false);

    next.click();
    await waitFor(() => navText() === '2 / 2');
    next.click();
    await waitFor(() => navText() === '1 / 2');
    previous.click();
    await waitFor(() => navText() === '2 / 2');
  });

  it('uses builtin type directions and custom template names in the generated table', async () => {
    await saveNoteTypeLocally(getRuntime().store, {
      typeId: CUSTOM_ID,
      name: '질문 유형',
      definition: customDefinition,
      versionId: `${CUSTOM_ID}@1`,
      parentId: null,
      now: NOW
    });
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    await waitFor(() => [...typeSelect.options].some((option) => option.value === CUSTOM_ID));
    typeSelect.value = CUSTOM_ID;
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-q') !== null);

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-q')!, 'Question');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-a')!, 'Answer');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 2 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );
    expect(directionCells(target)).toEqual(['질문 → 답', '답 → 질문']);
    expect(normalizedText(target)).toContain('* 필수 입력 · 값이 없는 선택 필드는 숨겨집니다.');

    const templateSelect = target.querySelector<HTMLSelectElement>(
      'select[aria-label="템플릿 방향"]'
    );
    expect(templateSelect).not.toBeNull();
    expect([...templateSelect!.options].map((option) => option.textContent?.trim())).toEqual([
      '질문 → 답',
      '답 → 질문'
    ]);
    expect(target.querySelector('button[aria-label="이전 카드"]')).toBeNull();
    expect(target.querySelector('button[aria-label="다음 카드"]')).toBeNull();
    templateSelect!.value = '1';
    templateSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(
      () =>
        target.querySelector('.generated-table tr.active')?.textContent?.includes('답 → 질문') ??
        false
    );

    typeSelect.value = 'type';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-answer') !== null);
    const backField = target.querySelector<HTMLTextAreaElement>('#field-answer')!;
    const frontField = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    typeInto(frontField, 'Typed question');
    typeInto(backField, 'Typed answer');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );
    expect(directionCells(target)).toEqual(['앞면 → 뒷면']);
  });

  it('refreshes the preview to the latest edit after the debounce window', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    const front = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    const back = target.querySelector<HTMLTextAreaElement>('#field-back')!;

    typeInto(front, 'first front');
    await flush();
    typeInto(front, 'second front');
    typeInto(back, 'second back');

    const previewPane = () => target.querySelector('.preview-pane') as HTMLElement;
    await waitFor(() => normalizedText(previewPane()).includes('second front'));
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();
    const previewText = normalizedText(previewPane());
    expect(previewText).toContain('second front');
    expect(previewText).toContain('second back');
    expect(previewText).not.toContain('first front');
  });

  it('shows panel card status summary, state dots and due dates in the stored timezone', async () => {
    const runtime = getRuntime();
    const settings = await runtime.db.settings.get('singleton');
    await runtime.db.settings.put({ ...settings!, timezone: 'UTC' });
    await saveNoteLocally(runtime.store, {
      id: 'note-status',
      deckId: 'deck-1',
      notetype: 'reversed',
      versionId: 'reversed@1',
      fields: { front: 'Status front', back: 'Status back' },
      now: NOW
    });
    const savedCards = await runtime.db.card.where('note_id').equals('note-status').toArray();
    expect(savedCards).toHaveLength(2);
    for (const card of savedCards) {
      const isReviewCard = card.card_ord === 0;
      await runtime.db.card.put({
        ...card,
        state: isReviewCard ? 2 : 1,
        due_at: NOW + (isReviewCard ? 2 : 3) * DAY
      });
    }

    const target = mountEditor({ noteId: 'note-status', mode: 'panel' });
    await waitFor(() => target.querySelector('.card-status-chip') !== null);
    const chip = target.querySelector('.card-status-chip')!;
    const chipText = normalizedText(chip);
    expect(chipText).toContain('연결된 카드 2장');
    expect(chipText).toContain('다음 복습 11. 16. 오후 10:13');
    expect(chip.querySelector('.state-dot.learning')).not.toBeNull();

    await waitFor(() => target.querySelectorAll('.generated-table tbody tr').length === 2);
    const rows = [...target.querySelectorAll('.generated-table tbody tr')].map((row) =>
      normalizedText(row)
    );
    expect(rows[0]).toContain('복습');
    expect(rows[0]).toContain('11. 16. 오후 10:13');
    expect(rows[0]?.length).toBeGreaterThan(0);
    expect(rows[1]).toContain('학습 중');
    expect(rows[1]).toContain('11. 17. 오후 10:13');
  });

  it('shows an empty card summary when an existing note has no active cards', async () => {
    const runtime = getRuntime();
    await saveNoteLocally(runtime.store, {
      id: 'note-no-cards',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'No cards front', back: 'No cards back' },
      now: NOW
    });
    await runtime.db.card.where('note_id').equals('note-no-cards').delete();

    const target = mountEditor({ noteId: 'note-no-cards', mode: 'panel' });
    await waitFor(() => target.querySelector('.card-status-chip') !== null);
    const chip = target.querySelector('.card-status-chip')!;
    expect(normalizedText(chip)).toContain('연결된 카드 0장');
    expect(normalizedText(chip)).toContain('예정 없음');
    expect(chip.querySelector('.state-dot.none')).not.toBeNull();
    await waitFor(() => normalizedText(target).includes('신규'));
  });
});
