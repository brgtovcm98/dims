// @vitest-environment jsdom
/**
 * Characterization safety net for the D11 apply-new-version dialog and save
 * gates (P05): cancel, missing version definitions, required-field blocking
 * and apply failures.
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
    }
  ],
  css: ''
};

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

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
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

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? '').replace(/\s+/g, ' ');
}

function mountEditor(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: 'note-1', mode: 'panel' } }));
  return target;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

async function seed(definitionV2: NoteTypeDefinition) {
  const runtime = getRuntime();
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
  await saveNoteTypeLocally(runtime.store, {
    typeId: 'custom',
    name: '단어',
    definition: definitionV2,
    versionId: 'v2',
    parentId: 'v1',
    now: NOW + 200
  });
  return runtime;
}

describe('NoteEditor version dialog characterization', () => {
  it('keeps the note at v1 when the apply dialog is canceled', async () => {
    const runtime = await seed(v2);
    const target = mountEditor();
    await waitFor(() => normalizedText(target).includes('새 버전 적용'));
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(normalizedText(dialog)).toContain('새 버전을 적용할까요?');
    buttonByText(dialog, '취소').click();
    await waitFor(() => document.querySelector('.dialog') === null);
    expect((await runtime.db.note.get('note-1'))?.version_id).toBe('v1');
    expect(normalizedText(target)).toContain('새 버전 적용');
  });

  it('shows an error when the newer version definition row is missing', async () => {
    const runtime = await seed(v2);
    const typeRow = (await runtime.db.note_type.get('custom'))!;
    await runtime.db.note_type.put({ ...typeRow, current_version_id: 'missing-v2' });
    const target = mountEditor();
    await waitFor(() => normalizedText(target).includes('새 버전 적용'));
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() =>
      normalizedText(target).includes('새 버전 정의를 찾을 수 없습니다: missing-v2')
    );
    expect(document.querySelector('.dialog')).toBeNull();
    expect((await runtime.db.note.get('note-1'))?.version_id).toBe('v1');
  });

  it('shows an error when the newer version definition cannot be read', async () => {
    const runtime = await seed(v2);
    const typeRow = (await runtime.db.note_type.get('custom'))!;
    await runtime.db.note_type_version.put({
      id: 'broken-v2',
      type_id: 'custom',
      parent_id: 'v1',
      definition: null as unknown as NoteTypeDefinition,
      created_at: NOW + 300,
      device_id: null,
      server_seq: 0
    });
    await runtime.db.note_type.put({ ...typeRow, current_version_id: 'broken-v2' });
    const target = mountEditor();
    await waitFor(() => normalizedText(target).includes('새 버전 적용'));
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => normalizedText(target).includes('새 버전 정의를 읽지 못했습니다.'));
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('blocks saving the new version until newly required fields are filled', async () => {
    const runtime = await seed(v3);
    const target = mountEditor();
    await waitFor(() => normalizedText(target).includes('새 버전 적용'));
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    expect(normalizedText(dialog)).toContain('미입력 필수 필드');
    buttonByText(dialog, '새 버전으로 편집').click();
    await waitFor(() => target.querySelector<HTMLTextAreaElement>('#field-f4') !== null);

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => normalizedText(target).includes('필수 필드를 입력하세요: 예문'));
    expect(document.querySelector('.dialog')).toBeNull();
    expect((await runtime.db.note.get('note-1'))?.version_id).toBe('v1');
  });

  it('shows the apply error inside the dialog when the note disappears before confirm', async () => {
    const runtime = await seed(v2);
    const target = mountEditor();
    await waitFor(() => normalizedText(target).includes('새 버전 적용'));
    buttonByText(target, '새 버전 적용').click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    const dialog = document.querySelector('.dialog') as HTMLElement;
    await runtime.db.note.delete('note-1');

    buttonByText(dialog, '버전 적용').click();
    await waitFor(() =>
      normalizedText(document.querySelector('.dialog') as HTMLElement).includes(
        'note not found: note-1'
      )
    );
    expect(document.querySelector('.dialog')).not.toBeNull();
    expect(await runtime.db.note.get('note-1')).toBeUndefined();
  });
});
