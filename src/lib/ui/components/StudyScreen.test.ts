// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { getRuntime } from '../runtime.js';
import { seedBuiltinData } from '../../client/__fixtures__/testing.js';
import { saveNoteLocally } from '../../client/write/actions/note.js';
import { saveNoteTypeLocally } from '../../client/write/actions/entities.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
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

function revealButton(root: ParentNode): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="정답 보기"]');
  if (!button) throw new Error('reveal button not found');
  return button;
}

describe('StudyScreen study card layouts', () => {
  it('shows the front, divider and back after revealing a custom block card', async () => {
    const runtime = getRuntime();
    const db = runtime.db;
    await Promise.all([db.note.clear(), db.card.clear(), db.outbox.clear()]);
    const definition: NoteTypeDefinition = {
      fields: [
        { id: 'f-word', name: '단어', kind: 'markdown', required: true },
        { id: 'f-meaning', name: '뜻', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f-word',
      templates: [
        {
          id: 't-word',
          name: '단어 → 뜻',
          mode: 'blocks',
          front: [{ field_id: 'f-word', style: 'title' }],
          back: [{ field_id: 'f-meaning', style: 'body' }]
        }
      ],
      css: ''
    };
    await saveNoteTypeLocally(runtime.store, {
      typeId: 'custom-words',
      name: 'Words',
      versionId: 'custom-words@1',
      definition,
      now: NOW
    });
    await saveNoteLocally(runtime.store, {
      id: 'custom-note-1',
      deckId: 'deck-1',
      notetype: 'custom-words',
      versionId: 'custom-words@1',
      fields: { 'f-word': 'Front word', 'f-meaning': 'Back meaning' },
      tags: [],
      now: NOW
    });

    const target = mountStudy();
    await waitFor(() => studyState.current?.note.id === 'custom-note-1');
    await flush();
    expect(target.querySelectorAll('.card-host')).toHaveLength(1);
    expect(target.textContent).toContain('Front word');

    revealButton(target).click();
    await waitFor(() => studyState.revealed);
    await waitFor(() => target.querySelectorAll('.card-host').length === 2);
    const hosts = [...target.querySelectorAll<HTMLElement>('.card-host')];
    expect(hosts.map((host) => host.getAttribute('data-card-face'))).toEqual(['front', 'back']);
    expect(hosts[0]?.textContent).toContain('Front word');
    expect(hosts[1]?.textContent).toContain('Back meaning');
    expect(target.querySelector('.card-divider')).not.toBeNull();
  });

  it('shows the filled cloze sentence above the divider and the memo hierarchy below', async () => {
    const runtime = getRuntime();
    const db = runtime.db;
    await Promise.all([db.note.clear(), db.card.clear(), db.outbox.clear()]);
    await saveNoteLocally(runtime.store, {
      id: 'cloze-note-1',
      deckId: 'deck-1',
      notetype: 'cloze',
      versionId: 'cloze@1',
      fields: {
        text: 'The capital is {{c1::Paris}} near the river.',
        memo: 'Memo title\n\nMemo description'
      },
      tags: [],
      now: NOW
    });

    const target = mountStudy();
    await waitFor(() => studyState.current?.note.id === 'cloze-note-1');
    await flush();
    const frontHost = target.querySelector<HTMLElement>('.cloze-sentence .card-host');
    expect(frontHost?.getAttribute('data-card-face')).toBe('front');
    expect(frontHost?.querySelector('.cloze')?.textContent).toBe('[···]');

    revealButton(target).click();
    await waitFor(() => studyState.revealed);
    await waitFor(
      () =>
        target
          .querySelector('.cloze-face.revealed .cloze-memo .card-host')
          ?.textContent?.includes('Memo description') ?? false
    );
    expect(studyState.current?.clozeMemoHtml).toContain('Memo title');
    expect(studyState.current?.clozeBackHtml).not.toContain('Memo title');
    const hosts = [...target.querySelectorAll<HTMLElement>('.cloze-face.revealed .card-host')];
    expect(hosts).toHaveLength(2);
    expect(hosts[0]?.getAttribute('data-card-face')).toBe('front');
    expect(hosts[0]?.querySelector('.cloze')?.textContent).toBe('Paris');
    expect(hosts[0]?.textContent).not.toContain('Memo title');
    expect(hosts[1]?.getAttribute('data-card-face')).toBe('back');
    expect(hosts[1]?.textContent).toContain('Memo title');
    expect(hosts[1]?.textContent).toContain('Memo description');
    const divider = target.querySelector('.cloze-face.revealed .card-divider');
    expect(divider).not.toBeNull();
    expect(divider?.nextElementSibling?.classList.contains('cloze-memo')).toBe(true);
  });
});

describe('StudyScreen D06 shortcut panel', () => {
  it('opens with E, blocks Space/1 while open, saves and re-renders keeping reveal', async () => {
    mountStudy();
    await waitFor(
      () =>
        studyState.current?.note.id === 'note-1' &&
        document.querySelector('button[aria-label="정답 보기"]') !== null
    );
    await flush();
    const reveal = document.querySelector<HTMLButtonElement>('button[aria-label="정답 보기"]')!;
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

  it('recalculates the completion state when the next learning card becomes due', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const db = getRuntime().db;
      const card = (await db.card.toCollection().first())!;
      const dueAt = NOW + 30 * 60_000;
      await db.card.put({
        ...card,
        state: 1,
        step: 1,
        due_at: dueAt
      });

      const settle = async (): Promise<void> => {
        await tick();
        await vi.advanceTimersByTimeAsync(0);
        await tick();
      };
      const mountTarget = document.createElement('div');
      document.body.append(mountTarget);
      targets.push(mountTarget);
      instances.push(
        mount(StudyScreen, {
          target: mountTarget,
          props: { target: { type: 'deck', deckId: 'deck-1' } }
        })
      );
      for (let attempt = 0; attempt < 80; attempt += 1) {
        await settle();
        if (studyState.finished && studyState.futureDueAt === dueAt) break;
      }

      expect(studyState.finished).toBe(true);
      expect(studyState.futureDueAt).toBe(dueAt);
      expect(document.body.textContent).toContain('30분 뒤에 카드 1장을 다시 학습할 수 있습니다.');

      await vi.advanceTimersByTimeAsync(29 * 60_000);
      await settle();
      expect(studyState.finished).toBe(true);

      await vi.advanceTimersByTimeAsync(60_000);
      for (let attempt = 0; attempt < 80; attempt += 1) {
        await settle();
        if (!studyState.finished && studyState.current) break;
      }
      expect(studyState.finished).toBe(false);
      expect(studyState.current?.card.id).toBe(card.id);
      expect(document.body.textContent).not.toContain('뒤에 카드 1장을 다시 학습할 수 있습니다.');
    } finally {
      vi.useRealTimers();
    }
  });
});
