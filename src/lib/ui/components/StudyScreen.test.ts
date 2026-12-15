// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import { studyState } from '../state/study.svelte.ts';
import StudyScreen from './StudyScreen.svelte';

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
  await saveNoteLocally(getRuntime().store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'basic',
    versionId: 'basic@1',
    fields: { front: 'Front', back: 'Back', memo: '' },
    tags: [],
    now: NOW
  });
});

afterEach(async () => {
  studyState.stop();
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean | Promise<boolean>, attempts = 100) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flush();
  }
  throw new Error('condition not reached');
}

function mountStudy(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(StudyScreen, {
      target,
      props: { target: { type: 'deck', deckId: 'deck-1' } }
    })
  );
  return target;
}

function key(name: string) {
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  );
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('StudyScreen D06 shortcut panel', () => {
  it('opens with E, blocks Space/1 while open, saves and re-renders keeping reveal', async () => {
    mountStudy();
    await waitFor(() => studyState.current !== null);
    await flush();
    const reveal = [...document.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === '정답 보기'
    ) as HTMLButtonElement;
    reveal.click();
    await flush();
    expect(studyState.revealed).toBe(true);
    const originalCardId = studyState.current?.card.id;

    key('e');
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    await waitFor(() => dialog.querySelector('#field-front') !== null);

    key(' ');
    key('1');
    await flush();
    const db = getRuntime().db;
    expect(await db.review_log.count()).toBe(0);
    expect(studyState.current?.card.id).toBe(originalCardId);
    expect(studyState.revealed).toBe(true);

    const field = dialog.querySelector<HTMLTextAreaElement>('#field-front')!;
    field.value = 'Updated during study';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    buttonByText(dialog, '저장 후 돌아가기').click();
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    await waitFor(() => studyState.current?.note.fields.front === 'Updated during study');
    expect(studyState.current?.frontHtml).toContain('Updated during study');
    expect(studyState.current?.card.id).toBe(originalCardId);
    expect(studyState.revealed).toBe(true);
    expect(await db.review_log.count()).toBe(0);
  });
});
