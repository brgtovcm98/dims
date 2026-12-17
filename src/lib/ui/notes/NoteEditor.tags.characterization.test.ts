// @vitest-environment jsdom
/**
 * Characterization safety net for tag editing (P05, D 2절): suggestions,
 * keyboard add/remove rules and persistence through the local note write.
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
    db.sync_state.clear()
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

function chipNames(root: ParentNode): string[] {
  return [...root.querySelectorAll('.chips .chip')].map(
    (chip) => chip.childNodes[0]?.textContent?.trim() ?? ''
  );
}

describe('NoteEditor tag characterization', () => {
  it('suggests tags, handles add/remove keys and IME, and persists tags on save', async () => {
    const db = getRuntime().db;
    for (const tag of ['english::nouns', 'english::verbs', 'other']) {
      await db.note_tag.put({
        note_id: 'other-note',
        tag,
        created_at: NOW,
        updated_at: NOW,
        deleted_at: null,
        device_id: null,
        server_seq: 0
      });
    }
    const savedIds: string[] = [];
    const target = mountEditor({ onSaved: (id: string) => savedIds.push(id) });
    await waitFor(() => target.querySelector<HTMLInputElement>('#note-tags') !== null);
    const tagInput = target.querySelector<HTMLInputElement>('#note-tags')!;
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-front')!, 'Tag front');
    typeInto(target.querySelector<HTMLTextAreaElement>('#field-back')!, 'Tag back');

    typeInto(tagInput, 'english');
    await waitFor(() => {
      const options = [...target.querySelectorAll<HTMLOptionElement>('#tag-suggestions option')];
      return (
        options.length === 2 &&
        options.map((option) => option.value).join(',') === 'english::nouns,english::verbs'
      );
    });

    tagInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })
    );
    await flush();
    expect(chipNames(target)).toEqual([]);
    expect(tagInput.value).toBe('english');

    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitFor(() => chipNames(target).join(',') === 'english');
    expect(tagInput.value).toBe('');

    typeInto(tagInput, 'English');
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(chipNames(target)).toEqual(['english']);

    typeInto(tagInput, 'Korean, Words');
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: ',', bubbles: true }));
    await waitFor(() => chipNames(target).join(',') === 'english,korean,words');
    expect(tagInput.value).toBe('');

    typeInto(tagInput, '   ');
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(chipNames(target)).toEqual(['english', 'korean', 'words']);
    typeInto(tagInput, '');

    target.querySelector<HTMLButtonElement>('button[aria-label="korean 제거"]')!.click();
    await waitFor(() => chipNames(target).join(',') === 'english,words');

    await waitFor(
      () =>
        target.querySelectorAll('.generated-table tbody tr').length === 1 &&
        !normalizedText(target).includes('필수 값이 비어 있습니다')
    );
    buttonByText(target, '노트 저장').click();
    await waitFor(() => savedIds.length === 1);
    const noteId = savedIds[0]!;

    const tags = await db.note_tag.where('note_id').equals(noteId).toArray();
    expect(
      tags
        .filter((row) => row.deleted_at === null)
        .map((row) => row.tag)
        .sort()
    ).toEqual(['english', 'words']);
    const ops = await db.outbox.orderBy('device_seq').toArray();
    expect(
      ops
        .filter((op) => op.kind === 'upsert' && op.entity === 'note_tag')
        .map((op) => op.entity_id)
        .sort()
    ).toEqual([`${noteId}:english`, `${noteId}:words`]);
  });

  it('soft-deletes removed tags when an existing note is saved', async () => {
    const runtime = getRuntime();
    await saveNoteLocally(runtime.store, {
      id: 'note-tags-existing',
      deckId: 'deck-1',
      notetype: 'basic',
      versionId: 'basic@1',
      fields: { front: 'Existing front', back: 'Existing back' },
      tags: ['old-tag', 'keep-tag'],
      now: NOW
    });
    const savedIds: string[] = [];
    const target = mountEditor({
      noteId: 'note-tags-existing',
      onSaved: (id: string) => savedIds.push(id)
    });
    await waitFor(() => target.querySelector<HTMLInputElement>('#note-tags') !== null);
    await waitFor(() => chipNames(target).sort().join(',') === 'keep-tag,old-tag');

    target.querySelector<HTMLButtonElement>('button[aria-label="old-tag 제거"]')!.click();
    await waitFor(() => chipNames(target).join(',') === 'keep-tag');
    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => savedIds.length === 1);

    const rows = await runtime.db.note_tag.where('note_id').equals('note-tags-existing').toArray();
    const rowByTag = new Map(rows.map((row) => [row.tag, row]));
    expect(rowByTag.get('keep-tag')?.deleted_at).toBeNull();
    expect(rowByTag.get('old-tag')?.deleted_at).toBe(NOW);
    const deleteOps = (await runtime.db.outbox.toArray()).filter(
      (op) => op.kind === 'delete' && op.entity === 'note_tag'
    );
    expect(deleteOps).toHaveLength(1);
    expect(deleteOps[0]!.entity_id).toBe('note-tags-existing:old-tag');
  });
});
