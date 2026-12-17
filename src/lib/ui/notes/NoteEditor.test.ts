// @vitest-environment jsdom
/**
 * Screen-level note delete (P05): with the production runtime registered, the
 * editor's delete button performs the real local tombstone cascade and leaves
 * one `delete note` outbox op (F 1·3절, B 4절).
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getDimsDB } from '../../client/index.js';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import type { DimsDB } from '../../client/index.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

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

async function seedNote(db: DimsDB): Promise<void> {
  await db.note.put({
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'Front', back: 'Back' },
    sort_text: 'front',
    checksum: 1,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  });
  await db.card.put({
    id: 'card-1',
    note_id: 'note-1',
    template_id: null,
    card_ord: 0,
    deck_id: 'deck-1',
    state: 0,
    due_at: NOW,
    stability: null,
    stability_fast: null,
    difficulty: null,
    step: 0,
    reps: 0,
    lapses: 0,
    last_review_at: null,
    suspended: 0,
    buried_until: null,
    model_version: 'FSRS-7',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  });
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('NoteEditor delete (P05)', () => {
  it('deletes the note locally and enqueues one delete op through the runtime store', async () => {
    const runtime = getRuntime();
    await seedBuiltinData(runtime.db, NOW);
    await seedNote(runtime.db);

    let deleted = false;
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(NoteEditor, {
        target,
        props: { noteId: 'note-1', mode: 'panel', onDeleted: () => (deleted = true) }
      })
    );

    await waitFor(() => buttonByTextOrNull(target, '노트 삭제') !== null);
    const deleteButton = buttonByText(target, '노트 삭제');
    expect(deleteButton.disabled).toBe(false);

    deleteButton.click();
    await waitFor(() => document.querySelector('.dialog .actions button') !== null);
    expect(document.querySelector('.dialog h2')?.textContent).toBe('노트를 삭제할까요?');
    const confirm = [...document.querySelectorAll('.dialog .actions button')].find(
      (candidate) => candidate.textContent?.trim() === '노트 삭제'
    ) as HTMLButtonElement;
    confirm.click();
    await waitFor(() => deleted);

    const db = getDimsDB();
    expect((await db.note.get('note-1'))?.deleted_at).not.toBeNull();
    expect((await db.card.get('card-1'))?.deleted_at).not.toBeNull();

    const ops = await db.outbox.toArray();
    const deleteOps = ops.filter((op) => op.kind === 'delete');
    expect(deleteOps).toHaveLength(1);
    expect(deleteOps[0]).toMatchObject({ entity: 'note', entity_id: 'note-1' });
    expect(deleteOps[0]!.payload).toMatchObject({ deleted_at: expect.any(Number) });
  });

  it('shows the restored D04 info and keeps the note when canceled', async () => {
    const runtime = getRuntime();
    await seedBuiltinData(runtime.db, NOW);
    await runtime.db.outbox.clear();
    await seedNote(runtime.db);
    await runtime.db.card.clear();
    const seeded = (await runtime.db.note.get('note-1'))!;
    await runtime.db.note.put({
      ...seeded,
      notetype: 'reversed',
      version_id: 'reversed@1',
      fields: { front: '見直す', back: '다시 검토하다' },
      sort_text: '見直す'
    });

    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(
      mount(NoteEditor, {
        target,
        props: { noteId: 'note-1', mode: 'panel' }
      })
    );

    await waitFor(() => buttonByTextOrNull(target, '노트 삭제') !== null);
    buttonByText(target, '노트 삭제').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector<HTMLElement>('.dialog')!;
    expect(dialog.querySelector('h2')?.textContent).toBe('노트를 삭제할까요?');
    expect(dialog.querySelector('.path')?.textContent).toBe(
      'Group / Deck / 見直す · 다시 검토하다'
    );
    const labels = [...dialog.querySelectorAll('.stat-label')].map((item) =>
      item.textContent?.trim()
    );
    const values = [...dialog.querySelectorAll('.stat-value')].map((item) =>
      item.textContent?.trim()
    );
    expect(labels).toEqual(['삭제할 노트', '삭제할 카드']);
    expect(values).toEqual(['1개', '2장']);
    expect(dialog.querySelector('.warning')?.textContent).toBe(
      '이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.'
    );
    const confirm = [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (candidate) => candidate.textContent?.trim() === '노트 삭제'
    )!;
    expect(confirm.querySelector('svg')).not.toBeNull();

    [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')]
      .find((candidate) => candidate.textContent?.trim() === '취소')!
      .click();
    await waitFor(() => document.querySelector('.dialog') === null);

    expect((await runtime.db.note.get('note-1'))?.deleted_at).toBeNull();
    const deleteOps = (await runtime.db.outbox.toArray()).filter((op) => op.kind === 'delete');
    expect(deleteOps).toHaveLength(0);
  });
});

function buttonByTextOrNull(root: ParentNode, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === text
    ) ?? null
  );
}
