// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getDimsDB } from '../../client/index.js';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import NoteEditor from './NoteEditor.svelte';

const NOW = 1_700_000_000_000;
const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

beforeEach(async () => {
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
  await db.note.put({
    id: 'note-1',
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'Front', back: 'Back', memo: '' },
    sort_text: 'Front',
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
  await db.note_tag.put({
    note_id: 'note-1',
    tag: 'c5-tag',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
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

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function mountStudy(props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(NoteEditor, {
      target,
      props: { noteId: 'note-1', mode: 'study', ...props }
    })
  );
  return target;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('NoteEditor D06 study mode', () => {
  it('renders desktop panel info, fields, tags, media, card summary and saves', async () => {
    let closed = 0;
    const target = mountStudy({ sheet: false, onClose: () => (closed += 1) });
    await waitFor(() => target.querySelector('#field-front') !== null);

    const dialog = target.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(target.textContent).toContain('단축키 E');
    expect(target.textContent).toContain('유형: 기본 (고정)');
    expect(target.textContent).toContain('덱: Group / Deck');
    expect(target.textContent).toContain('미디어 첨부 (≤20MB)');
    expect(target.textContent).toContain('연결된 카드 1장 · 오늘 복습 예정');
    expect(target.textContent).toContain('닫으면 현재 카드를 다시 렌더링합니다.');
    expect(target.textContent).toContain('c5-tag');
    expect(target.textContent).not.toContain('노트 삭제');
    expect(target.textContent).not.toContain('노트 유형 관리');

    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    field.value = 'Edited front';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(target, '저장 후 돌아가기').click();
    await waitFor(() => closed === 1);

    const db = getDimsDB();
    expect((await db.note.get('note-1'))?.fields.front).toBe('Edited front');
    const ops = await db.outbox.toArray();
    expect(ops.some((op) => op.kind === 'upsert' && op.entity === 'note')).toBe(true);
  });

  it('renders the phone sheet header and tabs', async () => {
    const target = mountStudy({ sheet: true, onClose: () => undefined });
    await waitFor(() => target.querySelector('#field-front') !== null);
    expect(target.querySelector('.editor.study.sheet')).not.toBeNull();
    expect(buttonByText(target, '취소')).toBeTruthy();
    expect(buttonByText(target, '저장')).toBeTruthy();
    const tabs = [...target.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim());
    expect(tabs).toEqual(['편집', '미리보기']);
    expect(target.textContent).toContain('유형: 기본 (고정)');
    expect(target.textContent).toContain('미디어 첨부 (≤20MB)');
  });

  it('asks before closing dirty changes and keeps the note on cancel', async () => {
    let closed = 0;
    const target = mountStudy({ sheet: false, onClose: () => (closed += 1) });
    await waitFor(() => target.querySelector('#field-front') !== null);
    const field = target.querySelector<HTMLTextAreaElement>('#field-front')!;
    field.value = 'Unsaved front';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    buttonByText(target, '취소').click();
    await waitFor(() =>
      [...document.querySelectorAll('.dialog h2')].some((node) =>
        node.textContent?.includes('저장하지 않은 변경')
      )
    );
    expect(closed).toBe(0);
    const dialog = [...document.querySelectorAll('.dialog')].find((node) =>
      node.textContent?.includes('저장하지 않은 변경')
    )!;
    buttonByText(dialog, '취소').click();
    await flush();
    expect(closed).toBe(0);

    buttonByText(target, '취소').click();
    await waitFor(() =>
      [...document.querySelectorAll('.dialog')].some((node) =>
        node.textContent?.includes('저장하지 않은 변경')
      )
    );
    const confirm = [...document.querySelectorAll('.dialog')].find((node) =>
      node.textContent?.includes('저장하지 않은 변경')
    )!;
    buttonByText(confirm, '나가기').click();
    await waitFor(() => closed === 1);
    expect((await getDimsDB().note.get('note-1'))?.fields.front).toBe('Front');
  });

  it('restores focus to the previous element when closed', async () => {
    const previous = document.createElement('button');
    previous.textContent = 'open';
    document.body.append(previous);
    targets.push(previous);
    previous.focus();

    const target = mountStudy({ sheet: false, onClose: () => undefined });
    await waitFor(() => target.querySelector('#field-front') !== null);
    expect(target.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    await unmount(instances.pop()!);
    await flush();
    expect(document.activeElement).toBe(previous);
  });
});
