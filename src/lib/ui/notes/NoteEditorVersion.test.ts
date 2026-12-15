// @vitest-environment jsdom
/**
 * P05 D11 component flow: preview migrated/dropped values and card counts,
 * apply while preserving card id/review history, and edit newly required
 * fields before saving a version transition.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { Rating } from 'ts-fsrs';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally, upsertDeckLocally } from '../../client/write/actions/entities.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import { reviewCardLocally } from '../../client/write/actions/review.js';
import { customCardId } from '../../core/ids/uuidv5.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;

const field = (id: string, name: string, required = false) => ({
  id,
  name,
  kind: 'markdown' as const,
  required
});

const v1: NoteTypeDefinition = {
  fields: [field('f1', '단어', true), field('f2', '뜻'), field('f3', '옛 필드')],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    },
    {
      id: 't2',
      name: '단어 → 옛 필드',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f3', style: 'body' }]
    }
  ],
  css: ''
};

const v2: NoteTypeDefinition = {
  fields: [field('f1', '표제어', true), field('f2', '의미'), field('f4', '예문')],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    },
    {
      id: 't3',
      name: '뜻 → 단어',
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

async function seed(definitionV2: NoteTypeDefinition) {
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
    name: '단어',
    definition: v1,
    versionId: 'v1',
    parentId: null,
    now: NOW
  });
  await saveNoteLocally(runtime.store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'custom',
    versionId: 'v1',
    fields: { f1: 'apple', f2: '사과', f3: 'legacy' },
    now: NOW + 1
  });
  const t1Id = await customCardId('note-1', 't1');
  await reviewCardLocally(runtime.store, {
    cardId: t1Id,
    rating: Rating.Good,
    durationMs: 500,
    now: NOW + 100
  });
  await saveNoteTypeLocally(runtime.store, {
    typeId: 'custom',
    name: '단어',
    definition: definitionV2,
    versionId: 'v2',
    parentId: 'v1',
    now: NOW + 200
  });
  return { runtime, t1Id };
}

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 100): Promise<void> {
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

function mountEditor(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: 'note-1', mode: 'panel' } }));
  return target;
}

describe('NoteEditor D11 version apply (P05)', () => {
  it('previews migrated/dropped values and card counts, then applies keeping card state', async () => {
    const { runtime, t1Id } = await seed(v2);
    const t2Id = await customCardId('note-1', 't2');
    const t3Id = await customCardId('note-1', 't3');
    const target = mountEditor();

    await waitFor(() => target.textContent?.includes('새 버전 적용') ?? false);
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    const dialogText = (dialog.textContent ?? '').replace(/\s+/g, ' ');
    expect(dialogText).toContain('이 노트에만 적용됩니다. 다른 노트는 변경되지 않습니다.');
    const summary = [...dialog.querySelectorAll('.apply-stat')].map((stat) => ({
      label: stat.querySelector('.apply-stat-label')?.textContent?.trim(),
      value: stat.querySelector('.apply-stat-value')?.textContent?.trim()
    }));
    expect(summary).toEqual([
      { label: '유지', value: '1장' },
      { label: '생성', value: '1장' },
      { label: '제외', value: '1장' }
    ]);
    expect(dialogText).toContain('기존 필드 값과 카드의 학습 기록이 유지됩니다.');
    const details = dialog.querySelector<HTMLDetailsElement>('details.apply-details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(dialogText).toContain('값 이전');
    expect(dialogText).toContain('apple');
    expect(dialogText).toContain('제외될 필드 값');
    expect(dialogText).toContain('legacy');

    buttonByText(dialog, '버전 적용').click();
    await waitFor(async () => (await runtime.db.note.get('note-1'))?.version_id === 'v2');
    await waitFor(() => document.querySelector('.dialog') === null);

    const note = (await runtime.db.note.get('note-1'))!;
    expect(note.fields).toEqual({ f1: 'apple', f2: '사과', f4: '' });
    const kept = (await runtime.db.card.get(t1Id))!;
    expect(kept.state).not.toBe(0);
    expect(kept.deleted_at).toBeNull();
    expect(await runtime.db.review_log.where('card_id').equals(t1Id).count()).toBe(1);
    expect((await runtime.db.card.get(t2Id))?.deleted_at).not.toBeNull();
    expect((await runtime.db.card.get(t3Id))?.deleted_at).toBeNull();

    const noteOp = (await runtime.db.outbox.orderBy('device_seq').toArray())
      .filter((op) => op.entity === 'note')
      .at(-1)!;
    expect(noteOp.payload).toMatchObject({
      version_id: 'v2',
      original_version_id: 'v1'
    });
  });

  it('persists deck and tag edits made in the editor when applying a new version', async () => {
    const { runtime, t1Id } = await seed(v2);
    await upsertDeckLocally(runtime.store, {
      id: 'deck-2',
      groupName: 'Group',
      name: 'Deck 2',
      now: NOW + 300
    });
    const target = mountEditor();

    await waitFor(() => target.textContent?.includes('새 버전 적용') ?? false);
    const deckSelect = target.querySelector<HTMLSelectElement>('#note-deck')!;
    deckSelect.value = 'deck-2';
    deckSelect.dispatchEvent(new Event('change', { bubbles: true }));
    const tagInput = target.querySelector<HTMLInputElement>('input[placeholder^="태그 입력"]')!;
    tagInput.value = 'foo';
    tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitFor(() => target.textContent?.includes('foo') ?? false);

    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    buttonByText(document.querySelector('.dialog') as HTMLElement, '버전 적용').click();
    await waitFor(async () => (await runtime.db.note.get('note-1'))?.version_id === 'v2');

    const note = (await runtime.db.note.get('note-1'))!;
    expect(note.deck_id).toBe('deck-2');
    expect((await runtime.db.card.get(t1Id))?.deck_id).toBe('deck-2');
    const tags = await runtime.db.note_tag.where('note_id').equals('note-1').toArray();
    expect(tags.filter((row) => row.deleted_at === null).map((row) => row.tag)).toEqual(['foo']);
    const ops = await runtime.db.outbox.orderBy('device_seq').toArray();
    expect(
      ops.some(
        (op) => op.kind === 'upsert' && op.entity === 'note_tag' && op.entity_id === 'note-1:foo'
      )
    ).toBe(true);
    expect(ops.filter((op) => op.entity === 'note').at(-1)?.payload).toMatchObject({
      deck_id: 'deck-2',
      version_id: 'v2',
      original_version_id: 'v1'
    });
  });

  it('loads the new fields for editing when required values are missing', async () => {
    const v3: NoteTypeDefinition = {
      fields: [field('f1', '표제어', true), field('f2', '의미'), field('f4', '예문', true)],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: '단어 → 뜻',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f2', style: 'body' }]
        },
        {
          id: 't4',
          name: '단어 → 예문',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f4', style: 'body' }]
        }
      ],
      css: ''
    };
    const { runtime } = await seed(v3);
    const target = mountEditor();

    await waitFor(() => target.textContent?.includes('새 버전 적용') ?? false);
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    let dialog = document.querySelector('.dialog') as HTMLElement;
    expect(dialog.textContent).toContain('미입력 필수 필드');
    expect(dialog.textContent).toContain('예문');
    buttonByText(dialog, '새 버전으로 편집').click();

    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-f4') !== null);
    expect((await runtime.db.note.get('note-1'))?.version_id).toBe('v1');
    const textarea = target.querySelector<HTMLTextAreaElement>('#field-f4')!;
    textarea.value = 'apple example';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 220));
    await flush();
    await waitFor(() => !(target.textContent?.includes('카드가 0장') ?? false));

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    dialog = document.querySelector('.dialog') as HTMLElement;
    expect((dialog.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      '생성 1장 · 유지 1장 · 제외 1장'
    );
    buttonByText(dialog, '버전 적용').click();
    await waitFor(async () => (await runtime.db.note.get('note-1'))?.version_id === 'v2');
    const note = (await runtime.db.note.get('note-1'))!;
    expect(note.fields).toEqual({ f1: 'apple', f2: '사과', f4: 'apple example' });
  });
});
