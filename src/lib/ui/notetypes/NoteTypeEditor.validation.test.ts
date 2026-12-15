// @vitest-environment jsdom
/**
 * F7: P09 validation runs only after save (showErrors), not on every keystroke
 * while editing a large HTML template.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

const calls = vi.hoisted(() => ({ prepare: 0 }));

vi.mock('./model.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./model.js')>();
  return {
    ...actual,
    prepareDefinitionForSave: (draft: NoteTypeDefinition) => {
      calls.prepare += 1;
      return actual.prepareDefinitionForSave(draft);
    }
  };
});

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
      id: 'h1',
      name: 'HTML',
      mode: 'html',
      front_html: '<div>{{f:f1}}</div>',
      back_html: '<div>{{f:f2}}</div>'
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
    typeId: 'perf',
    name: 'Perf',
    definition,
    versionId: 'v1',
    parentId: null,
    now: NOW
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

describe('NoteTypeEditor validation cost (F7)', () => {
  it('does not run definition validation while typing until save shows errors', async () => {
    calls.prepare = 0;
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(NoteTypeEditor, { target, props: { typeId: 'perf' } }));
    await waitFor(() => target.querySelectorAll('tbody tr').length > 0);
    buttonByText(target, '카드 템플릿').click();
    await waitFor(() => target.querySelector('textarea[aria-label="앞면 HTML"]') !== null);
    calls.prepare = 0;

    const area = target.querySelector<HTMLTextAreaElement>('textarea[aria-label="앞면 HTML"]')!;
    const big = '<div></div>\n'.repeat(2700);
    for (let index = 0; index < 10; index += 1) {
      area.value = `${big}${index}`;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
    }
    expect(calls.prepare).toBe(0);

    area.value = '{{없는필드}}';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(calls.prepare).toBe(0);

    buttonByText(target, '변경 사항 저장').click();
    await waitFor(() => target.textContent?.includes('템플릿이 없는 필드를 참조합니다.') ?? false);
    expect(calls.prepare).toBeGreaterThan(0);
    expect(document.querySelector('.dialog')).toBeNull();
  });
});
