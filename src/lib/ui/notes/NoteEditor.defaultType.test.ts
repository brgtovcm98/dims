// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import { builtinNoteType } from '../../core/notetype/builtins.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;
const CUSTOM_ID = '00000000-0000-7000-8000-000000000001';

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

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
    db.sync_state.clear()
  ]);
  await seedBuiltinData(db, NOW);
  const basic = builtinNoteType('basic')!;
  await saveNoteTypeLocally(runtime.store, {
    typeId: CUSTOM_ID,
    name: '사용자 유형',
    definition: {
      ...basic.definition,
      templates: basic.definition.templates.map((t) => ({ ...t }))
    },
    versionId: `${CUSTOM_ID}@1`,
    parentId: null,
    now: NOW
  });
});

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

async function typeSelect(): Promise<HTMLSelectElement> {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteEditor, { target, props: { noteId: null } }));
  await waitFor(() => target.querySelector<HTMLSelectElement>('#note-type') !== null);
  const select = target.querySelector<HTMLSelectElement>('#note-type')!;
  await waitFor(() => select.value !== '');
  return select;
}

describe('NoteEditor default note type (P05)', () => {
  it('selects builtin basic even when a UUIDv7 user type sorts before it', async () => {
    const select = await typeSelect();
    expect(select.value).toBe('basic');
    expect([...select.options].map((option) => option.value)).toContain(CUSTOM_ID);
  });

  it('falls back to the first active type when basic is archived', async () => {
    const runtime = getRuntime();
    const basic = await runtime.db.note_type.get('basic');
    if (!basic) throw new Error('basic note type missing');
    await runtime.db.note_type.put({ ...basic, archived_at: NOW });
    const select = await typeSelect();
    expect(select.value).toBe(CUSTOM_ID);
  });
});
