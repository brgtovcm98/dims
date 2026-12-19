import { expect, test, type Locator } from '@playwright/test';
import type { CardRow, DeckRow, NoteRow, NoteTagRow } from '../../src/lib/client/db/tables.js';
import {
  goOffline,
  goOnline,
  localOutbox,
  localRows,
  openWithSession,
  revealNoteRow,
  seedDeck,
  seedNote,
  serverCardRows,
  serverDeckRow,
  serverNoteRow,
  serverNoteTagRows,
  statusText,
  syncNowAndWait,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

async function activate(locator: Locator): Promise<void> {
  await locator.evaluate((element) => (element as HTMLElement).click());
}

test('delete UI: P05/P04 note delete and P02 deck delete work offline and sync tombstones with cascades', async ({
  context
}) => {
  const noteDeckName = unique('Delete Notes Deck');
  const keepFront = unique('delete-keep-front');
  const p05Front = unique('delete-p05-front');
  const p04Front = unique('delete-p04-front');

  const noteDeckId = await seedDeck({ name: noteDeckName });
  const keep = await seedNote({
    deckId: noteDeckId,
    notetype: 'basic',
    fields: { front: keepFront, back: 'keep-back' },
    tags: ['del-keep'],
    cardOverrides: { state: 2, dueAt: Date.now() }
  });
  const p05 = await seedNote({
    deckId: noteDeckId,
    notetype: 'basic',
    fields: { front: p05Front, back: 'p05-back' },
    tags: ['del-p05'],
    cardOverrides: { state: 2, dueAt: Date.now() }
  });
  const p04 = await seedNote({
    deckId: noteDeckId,
    notetype: 'reversed',
    fields: { front: p04Front, back: unique('delete-p04-back') },
    tags: ['del-p04'],
    cardOverrides: { state: 2, dueAt: Date.now() }
  });

  const deckToDeleteName = unique('Delete Whole Deck');
  const deckToDeleteId = await seedDeck({ name: deckToDeleteName });
  const deckNoteOne = await seedNote({
    deckId: deckToDeleteId,
    notetype: 'basic',
    fields: { front: unique('delete-deck-one'), back: 'deck-one-back' },
    tags: ['del-deck-one']
  });
  const deckNoteTwo = await seedNote({
    deckId: deckToDeleteId,
    notetype: 'reversed',
    fields: { front: unique('delete-deck-two'), back: unique('delete-deck-two-back') },
    tags: ['del-deck-two']
  });

  const isPhone = test.info().project.name === 'phone-chromium';
  const page = await openWithSession(context, { name: 'Delete scenario device' });
  await waitForHome(page);
  await waitForDeck(page, noteDeckName);
  await waitForDeck(page, deckToDeleteName);

  // Pre-load the route chunks that the offline phase navigates between.
  await page.getByRole('link', { name: noteDeckName }).press('Enter');
  await expect(page).toHaveURL(new RegExp(`/study/${noteDeckId}`));
  await expect(page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' })).toBeVisible();
  await page.getByRole('button', { name: '나가기' }).click();
  await waitForHome(page);

  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
  await expect(await revealNoteRow(page, p04Front)).toBeVisible();
  await page.goto(`/notes/${p05.noteId}`);
  await expect(page.getByRole('heading', { name: '노트 편집' })).toBeVisible();
  await expect(page.locator('#field-front')).toHaveValue(p05Front);
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
  await page.goto(`/notes/${p05.noteId}`);
  await expect(page.locator('#field-front')).toHaveValue(p05Front);

  await goOffline(context, page);

  await test.step('P05 delete note offline', async () => {
    await page.getByRole('button', { name: '노트 삭제', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: '노트를 삭제할까요?' })).toBeVisible();
    await expect(dialog.locator('.path')).toContainText(noteDeckName);
    const stats = dialog.locator('.stats');
    await expect(stats).toContainText('삭제할 노트');
    await expect(stats).toContainText('1개');
    await expect(stats).toContainText('삭제할 카드');
    await expect(stats).toContainText('1장');
    await expect(dialog.locator('.warning')).toHaveText(
      '이 노트에서 만든 카드도 함께 삭제됩니다. 복구할 수 없습니다.'
    );
    await dialog.getByRole('button', { name: '노트 삭제', exact: true }).click();

    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: '검색' }).fill(p05Front);
    await expect(page.locator('.notes-screen p.count')).toHaveText(/^0 \/ \d+개$/);
    await expect(
      page.locator('tbody tr, ul.card-list li.note-card').filter({ hasText: p05Front })
    ).toHaveCount(0);
  });

  await test.step('P04 delete note offline', async () => {
    await page.getByRole('searchbox', { name: '검색' }).fill(p04Front);
    const checkbox = page.getByRole('checkbox', { name: `${p04Front} 선택` });
    await expect(checkbox).toBeVisible();
    await checkbox.check();
    await expect(page.getByRole('region', { name: '선택한 노트 작업' })).toBeVisible();
    const deleteButton = page.getByRole('button', { name: '삭제', exact: true });
    const dialog = page.getByRole('dialog');
    await deleteButton.click();
    await expect(dialog.getByRole('heading', { name: '노트를 삭제할까요?' })).toBeVisible();
    await expect(dialog).toContainText('선택한 노트 1개');
    await dialog.getByRole('button', { name: '노트 삭제', exact: true }).click();

    await expect(page.locator('.notes-screen p.count')).toHaveText(/^0 \/ \d+개$/);
    await expect(
      page.locator('tbody tr, ul.card-list li.note-card').filter({ hasText: p04Front })
    ).toHaveCount(0);
    await expect(page.getByText('노트를 삭제했습니다')).toBeVisible();
  });

  await expect
    .poll(async () => (await localOutbox(page)).map((op) => `${op.kind}:${op.entity}`))
    .toEqual(['delete:note', 'delete:note']);

  await test.step('study queue only shows the surviving note offline', async () => {
    const homeLink = page.getByRole('link', { name: '홈', exact: true }).first();
    // The phone P04 bottom nav can sit under the page's main hit-test area
    // (reported UI bug); dispatch the anchor click so SvelteKit navigates.
    if (isPhone) await activate(homeLink);
    else await homeLink.click();
    await waitForHome(page);
    await page.getByRole('link', { name: noteDeckName }).press('Enter');
    await expect(page).toHaveURL(new RegExp(`/study/${noteDeckId}`));

    const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
    await expect(cardArea).toBeVisible();
    await expect(cardArea).toContainText(keepFront);
    await expect(page.locator('body')).not.toContainText(p05Front);
    await expect(page.locator('body')).not.toContainText(p04Front);
    await expect(page.getByRole('heading', { name: '오늘 학습 끝' })).toHaveCount(0);

    await page.getByRole('button', { name: '나가기' }).click();
    await waitForHome(page);
  });

  await test.step('P02 delete deck offline with D02 counts', async () => {
    const deckRow = page.locator('tr.deck-row').filter({ hasText: deckToDeleteName });
    await expect(deckRow).toBeVisible();
    await deckRow.getByRole('button', { name: `${deckToDeleteName} 덱 메뉴` }).click();
    await deckRow.getByRole('menuitem', { name: '덱 삭제', exact: true }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: '덱을 삭제할까요?' })).toBeVisible();
    await expect(dialog).toContainText(deckToDeleteName);
    await expect(dialog.locator('.stats')).toContainText('삭제할 노트');
    await expect(dialog.locator('.stats')).toContainText('2개');
    await expect(dialog.locator('.stats')).toContainText('삭제할 카드');
    await expect(dialog.locator('.stats')).toContainText('3장');
    await dialog.getByRole('button', { name: '덱 삭제', exact: true }).click();

    await expect(page.locator('tr.deck-row').filter({ hasText: deckToDeleteName })).toHaveCount(0, {
      timeout: 20_000
    });
  });

  await expect
    .poll(async () => (await localOutbox(page)).map((op) => `${op.kind}:${op.entity}`))
    .toEqual(['delete:note', 'delete:note', 'delete:deck']);
  await expect.poll(async () => await statusText(page)).toContain('미전송 3건');

  const localNotes = await localRows<NoteRow>(page, 'note');
  const localCards = await localRows<CardRow>(page, 'card');
  const localTags = await localRows<NoteTagRow>(page, 'note_tag');
  const localDecks = await localRows<DeckRow>(page, 'deck');

  expect(localNotes.find((row) => row.id === p05.noteId)?.deleted_at).not.toBeNull();
  expect(localNotes.find((row) => row.id === p04.noteId)?.deleted_at).not.toBeNull();
  expect(localNotes.find((row) => row.id === keep.noteId)?.deleted_at).toBeNull();
  expect(localNotes.find((row) => row.id === deckNoteOne.noteId)?.deleted_at).not.toBeNull();
  expect(localNotes.find((row) => row.id === deckNoteTwo.noteId)?.deleted_at).not.toBeNull();
  expect(localDecks.find((row) => row.id === deckToDeleteId)?.deleted_at).not.toBeNull();
  expect(localDecks.find((row) => row.id === noteDeckId)?.deleted_at).toBeNull();
  for (const cardId of [
    ...p05.cardIds,
    ...p04.cardIds,
    ...deckNoteOne.cardIds,
    ...deckNoteTwo.cardIds
  ]) {
    expect(localCards.find((row) => row.id === cardId)?.deleted_at).not.toBeNull();
  }
  for (const cardId of keep.cardIds) {
    expect(localCards.find((row) => row.id === cardId)?.deleted_at).toBeNull();
  }
  for (const [noteId, tag] of [
    [p05.noteId, 'del-p05'],
    [p04.noteId, 'del-p04'],
    [deckNoteOne.noteId, 'del-deck-one'],
    [deckNoteTwo.noteId, 'del-deck-two']
  ] as const) {
    expect(
      localTags.find((row) => row.note_id === noteId && row.tag === tag)?.deleted_at
    ).not.toBeNull();
  }

  await goOnline(context, page);
  await syncNowAndWait(page);

  await expect.poll(async () => (await localOutbox(page)).length, { timeout: 20_000 }).toBe(0);
  expect(await statusText(page)).toMatch(/동기화 완료/);
  expect(await statusText(page)).not.toMatch(/미전송 [1-9]/);

  await expect
    .poll(async () => (await serverNoteRow(p05.noteId))?.deletedAt ?? null, { timeout: 20_000 })
    .not.toBeNull();
  await expect
    .poll(async () => (await serverDeckRow(deckToDeleteId))?.deletedAt ?? null, {
      timeout: 20_000
    })
    .not.toBeNull();

  const serverP05 = await serverNoteRow(p05.noteId);
  const serverP04 = await serverNoteRow(p04.noteId);
  const serverP05Cards = await serverCardRows(p05.noteId);
  const serverP04Cards = await serverCardRows(p04.noteId);
  const serverP05Tags = await serverNoteTagRows(p05.noteId);
  const serverP04Tags = await serverNoteTagRows(p04.noteId);

  expect(serverP05?.deletedAt).not.toBeNull();
  expect(serverP05Cards).toHaveLength(1);
  expect(serverP05Tags).toHaveLength(1);
  for (const card of serverP05Cards) expect(card.deletedAt).toBe(serverP05?.deletedAt);
  for (const tag of serverP05Tags) expect(tag.deletedAt).toBe(serverP05?.deletedAt);

  expect(serverP04?.deletedAt).not.toBeNull();
  expect(serverP04Cards).toHaveLength(2);
  expect(serverP04Tags).toHaveLength(1);
  for (const card of serverP04Cards) expect(card.deletedAt).toBe(serverP04?.deletedAt);
  for (const tag of serverP04Tags) expect(tag.deletedAt).toBe(serverP04?.deletedAt);

  const serverDeck = await serverDeckRow(deckToDeleteId);
  expect(serverDeck?.deletedAt).not.toBeNull();
  for (const noteId of [deckNoteOne.noteId, deckNoteTwo.noteId]) {
    const serverNote = await serverNoteRow(noteId);
    expect(serverNote?.deletedAt).toBe(serverDeck?.deletedAt);
    const cards = await serverCardRows(noteId);
    expect(cards.length).toBe(noteId === deckNoteOne.noteId ? 1 : 2);
    for (const card of cards) expect(card.deletedAt).toBe(serverDeck?.deletedAt);
    const tags = await serverNoteTagRows(noteId);
    expect(tags).toHaveLength(1);
    for (const tag of tags) expect(tag.deletedAt).toBe(serverDeck?.deletedAt);
  }

  const keepNote = await serverNoteRow(keep.noteId);
  expect(keepNote?.deletedAt).toBeNull();
  expect((await serverDeckRow(noteDeckId))?.deletedAt).toBeNull();
  for (const card of await serverCardRows(keep.noteId)) {
    expect(card.deletedAt).toBeNull();
  }
  for (const tag of await serverNoteTagRows(keep.noteId)) {
    expect(tag.deletedAt).toBeNull();
  }
});
