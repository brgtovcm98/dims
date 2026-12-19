// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

vi.mock('$app/paths', () => ({
  resolve: (path: string, params?: Record<string, string>) =>
    path.replace('/(local)', '').replace('[id]', params?.id ?? '[id]')
}));

import NoteTypeList from './NoteTypeList.svelte';

const NOW = 1_700_000_000_000;
const definition: NoteTypeDefinition = {
  fields: [
    { id: 'f1', name: 'Front', kind: 'markdown', required: true },
    { id: 'f2', name: 'Back', kind: 'markdown', required: false }
  ],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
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
    typeId: 'custom',
    name: 'Words',
    definition,
    versionId: 'v1',
    parentId: null,
    now: NOW
  });
  await saveNoteLocally(runtime.store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'custom',
    versionId: 'v1',
    fields: { f1: 'apple', f2: '사과' },
    now: NOW + 1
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

async function mountList(): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(NoteTypeList, { target }));
  await waitFor(
    () =>
      target.querySelector('.list-actions .primary') !== null &&
      target.querySelectorAll('.type-row').length > 1
  );
  return target;
}

describe('NoteTypeList (C11a)', () => {
  it('separates custom and built-in sections and exposes shortcut/menu actions', async () => {
    const target = await mountList();

    expect(target.querySelector('h1')).toBeNull();
    expect(target.querySelector('.mobile-top')).toBeNull();
    expect(target.querySelector('.back-settings')).toBeNull();
    const create = target.querySelector('.list-actions .primary');
    expect(create?.textContent).toContain('새 유형 만들기');
    expect(create?.getAttribute('href')).toBe('/note-types/new');
    const phoneCreate = target.querySelector('.list-actions .mobile-create');
    expect(phoneCreate?.textContent).toContain('새 유형');
    expect(phoneCreate?.getAttribute('href')).toBe('/note-types/new');

    const customSection = target.querySelector('[aria-label="사용자 정의"]')!;
    expect(customSection).not.toBeNull();
    expect(customSection.textContent).toContain('Words');
    expect(customSection.textContent).toContain('노트가 사용 중이어서 삭제할 수 없습니다.');
    const noteAdd = [...customSection.querySelectorAll('a')].find(
      (link) => link.textContent?.replace(/\s+/g, ' ').trim() === '노트 추가'
    );
    expect(noteAdd?.getAttribute('href')).toBe('/notes/new');
    const edit = [...customSection.querySelectorAll('a')].find(
      (link) => link.textContent?.replace(/\s+/g, ' ').trim() === '유형 편집'
    );
    expect(edit?.getAttribute('href')).toBe('/note-types/custom');

    const trigger = customSection.querySelector<HTMLButtonElement>(
      'button[aria-label="Words 유형 메뉴"]'
    )!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(customSection.querySelector('details.type-menu')).toBeNull();
    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = customSection.querySelector<HTMLElement>('[role="menu"]')!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['이름 변경', '복제', '삭제']);
    expect(items[2]?.disabled).toBe(true);
    items[0]?.click();
    await waitFor(() => document.querySelector('.dialog') !== null);
    expect(document.querySelector('.dialog')?.textContent).toContain('유형 이름 변경');
  });

  it('keeps an open type menu mounted when a live data refresh arrives', async () => {
    const runtime = getRuntime();
    const target = await mountList();
    const customSection = target.querySelector('[aria-label="사용자 정의"]')!;
    const trigger = customSection.querySelector<HTMLButtonElement>(
      'button[aria-label="Words 유형 메뉴"]'
    )!;
    trigger.click();
    await flush();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = customSection.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(3);

    runtime.bus.emit(['note_type'], 'sync');
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();

    expect(target.contains(menu)).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(3);
  });

  it('keeps the empty custom link labels short on phone and full on desktop', async () => {
    const runtime = getRuntime();
    const db = runtime.db;
    await db.note_type_version.delete('v1');
    await db.note_type.delete('custom');
    const target = await mountList();
    const empty = target.querySelector('.empty-custom')!;
    expect(empty.querySelector('.empty-link-desktop')?.textContent).toBe('새 유형 만들기');
    expect(empty.querySelector('.empty-link-phone')?.textContent).toBe('새 유형');
    expect(empty.querySelector('.secondary-link')?.getAttribute('href')).toBe('/note-types/new');
  });

  it('renders built-in rows with lock, description, field-view link and copy button', async () => {
    const target = await mountList();
    const builtinSection = target.querySelector('[aria-label="기본 제공"]')!;
    expect(builtinSection.textContent).toContain('기본 유형은 복제해서 편집할 수 있습니다.');
    const rows = [...builtinSection.querySelectorAll('.builtin-row')];
    expect(rows).toHaveLength(4);
    expect(rows[0]?.textContent).toContain('앞면과 뒷면을 한 방향으로 학습합니다.');
    expect(rows[0]?.querySelector('.lock-icon svg')).not.toBeNull();
    const view = rows[0]?.querySelector('a.builtin-name');
    expect(view?.getAttribute('aria-label')).toBe('기본 필드 보기');
    expect(view?.getAttribute('href')).toBe('/note-types/basic');
    expect(rows[0]?.querySelector('button')?.getAttribute('aria-label')).toBe('기본 복제');
  });
});
