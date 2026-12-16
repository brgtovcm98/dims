// @vitest-environment jsdom
/**
 * Characterization safety net for NoteEditor save flows (P05, J 5절).
 *
 * Asserts user-visible banners, callbacks and local DB rows so splitting the
 * component into subcomponents/pure helpers does not change behavior.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;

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

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 100): Promise<void> {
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

function typeInto(element: HTMLTextAreaElement | HTMLInputElement, value: string): void {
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

describe('NoteEditor save characterization', () => {
  it('saves a new basic note locally, clears fields, and calls onSaved', async () => {
    const savedIds: string[] = [];
    const target = mountEditor({ noteId: null, onSaved: (id: string) => savedIds.push(id) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'New front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'New back');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );

    buttonByText(target, '노트 저장').click();
    await waitFor(() => savedIds.length === 1);

    const db = getRuntime().db;
    const notes = await db.note.toArray();
    expect(notes).toHaveLength(1);
    const saved = notes[0]!;
    expect(savedIds).toEqual([saved.id]);
    expect(saved).toMatchObject({
      deck_id: 'deck-1',
      notetype: 'basic',
      version_id: 'basic@1',
      fields: { front: 'New front', back: 'New back' },
      status: 'active',
      source: 'ui',
      deleted_at: null
    });
    const cards = await db.card.where('note_id').equals(saved.id).toArray();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ deck_id: 'deck-1', deleted_at: null });

    const ops = await db.outbox.toArray();
    const noteUpserts = ops.filter((op) => op.kind === 'upsert' && op.entity === 'note');
    expect(noteUpserts).toHaveLength(1);
    expect(noteUpserts[0]!.entity_id).toBe(saved.id);
    expect(noteUpserts[0]!.payload).toMatchObject({
      deck_id: 'deck-1',
      fields: { front: 'New front', back: 'New back' }
    });

    expect(normalizedText(target)).toContain('저장했습니다. 다음 노트를 입력하세요.');
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('');
    expect(target.querySelector<HTMLTextAreaElement>('#field-back')?.value).toBe('');
    expect(target.querySelector('.dirty')).toBeNull();
  });

  it('updates an existing note in panel mode and calls onSaved', async () => {
    const db = getRuntime().db;
    await saveNoteLocally(getRuntime().store, {
      id: 'note-1',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Original front', back: 'Original back' },
      now: NOW
    });
    const savedIds: string[] = [];
    const target = mountEditor({
      noteId: 'note-1',
      mode: 'panel',
      onSaved: (id: string) => savedIds.push(id)
    });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    expect(target.querySelector<HTMLTextAreaElement>('#field-front')?.value).toBe('Original front');

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'Updated front');
    await waitFor(() => normalizedText(target).includes('Updated front'));
    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => savedIds.length === 1);

    expect(savedIds).toEqual(['note-1']);
    const row = await db.note.get('note-1');
    expect(row?.fields).toEqual({ front: 'Updated front', back: 'Original back', memo: '' });
    expect(row?.updated_at).toBe(NOW);
    expect(await db.note.count()).toBe(1);
    const cardRows = await db.card.where('note_id').equals('note-1').toArray();
    expect(cardRows).toHaveLength(1);
    expect(normalizedText(target)).toContain('저장했습니다.');
    expect(target.querySelector('.dirty')).toBeNull();
  });

  it('shows the required-field error and writes nothing when a required value is missing', async () => {
    const savedIds: string[] = [];
    const target = mountEditor({ noteId: null, onSaved: (id: string) => savedIds.push(id) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    await waitFor(() => normalizedText(target).includes('필수 값이 비어 있습니다'));

    buttonByText(target, '노트 저장').click();
    await flush();
    await waitFor(() => normalizedText(target).includes('필수 필드를 입력하세요: 앞면'));

    const db = getRuntime().db;
    expect(await db.note.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect(savedIds).toEqual([]);
  });

  it('blocks saving a cloze note that generates zero cards', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'cloze';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-text') !== null);
    expect(target.querySelector('.cloze-btn')).not.toBeNull();

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-text')!, 'no cloze markers here');
    await waitFor(
      () =>
        normalizedText(target).includes('카드가 0장이라 저장할 수 없습니다') &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );

    buttonByText(target, '노트 저장').click();
    await flush();
    await waitFor(() =>
      normalizedText(target).includes('이 내용으로는 카드가 0장이라 저장할 수 없습니다.')
    );
    expect(await getRuntime().db.note.count()).toBe(0);
  });

  it('warns about a duplicate note but still allows saving', async () => {
    const runtime = getRuntime();
    await saveNoteLocally(runtime.store, {
      id: 'note-existing',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'duplicate front', back: 'old back' },
      now: NOW
    });
    const savedIds: string[] = [];
    const target = mountEditor({ onSaved: (id: string) => savedIds.push(id) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);

    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'duplicate front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'new back');
    await waitFor(() =>
      normalizedText(target).includes(
        '같은 유형에 정렬 값이 같은 노트가 있습니다. 중복일 수 있습니다(저장 가능).'
      )
    );

    buttonByText(target, '노트 저장').click();
    await waitFor(() => savedIds.length === 1);
    expect(await runtime.db.note.count()).toBe(2);
  });

  it('warns about nested cloze syntax but still allows saving', async () => {
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
    const typeSelect = target.querySelector<HTMLSelectElement>('#note-type')!;
    typeSelect.value = 'cloze';
    typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-text') !== null);

    typeInto(
      target.querySelector<HTMLTextAreaElement>('#field-text')!,
      '{{c1::outer {{c2::inner}}}}'
    );
    await waitFor(() =>
      normalizedText(target).includes(
        '중첩 클로즈가 있습니다(1개 필드). 저장은 가능하지만 렌더링이 의도와 다를 수 있습니다.'
      )
    );
  });

  it('shows the saving state and disables save until the local write finishes', async () => {
    const db = getRuntime().db;
    const savedIds: string[] = [];
    const target = mountEditor({ onSaved: (id: string) => savedIds.push(id) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'Pending front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'Pending back');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );

    const rawGet = db.note_type_version.get;
    const boundGet = rawGet.bind(db.note_type_version);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(db.note_type_version, 'get', {
      configurable: true,
      value: async (...args: Parameters<typeof boundGet>) => {
        await gate;
        return boundGet(...args);
      }
    });
    try {
      buttonByText(target, '노트 저장').click();
      await waitFor(() => normalizedText(target).includes('저장 중…'));
      const saveButton = buttonByText(target, '저장 중…');
      expect(saveButton.disabled).toBe(true);
      expect(savedIds).toEqual([]);

      release();
      await waitFor(() => savedIds.length === 1);
    } finally {
      Object.defineProperty(db.note_type_version, 'get', {
        configurable: true,
        value: rawGet
      });
    }
    expect(await db.note.count()).toBe(1);
  });

  it('shows an error when no deck is available to save into', async () => {
    const db = getRuntime().db;
    await db.deck.clear();
    const target = mountEditor();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'front');

    buttonByText(target, '노트 저장').click();
    await flush();
    await waitFor(() => normalizedText(target).includes('노트 유형과 덱을 먼저 선택하세요.'));
    expect(await db.note.count()).toBe(0);
  });

  it('shows the local save error when the note type version disappears before saving', async () => {
    const db = getRuntime().db;
    const decidedSaved: string[] = [];
    const target = mountEditor({ onSaved: (id: string) => decidedSaved.push(id) });
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-front') !== null);
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'Error front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'Error back');
    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );
    await db.note_type_version.delete('basic@1');

    buttonByText(target, '노트 저장').click();
    await flush();
    await waitFor(() => normalizedText(target).includes('note type version not found: basic@1'));
    expect(await db.note.count()).toBe(0);
    expect(decidedSaved).toEqual([]);
  });
});
