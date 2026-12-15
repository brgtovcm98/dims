import { expect, test } from '@playwright/test';
import type { NoteRow } from '../../src/lib/client/db/tables.js';
import {
  expectNoHorizontalOverflow,
  fillField,
  localRows,
  openWithSession,
  saveNote,
  seedDeck,
  seedNote,
  unique
} from './helpers';

test('C7 new note live preview updates and saves from the header', async ({
  context
}, testInfo) => {
  const deckName = unique('C7 Deck');
  const deckId = await seedDeck({ name: deckName });
  const front = unique('C7 front');
  const back = unique('C7 back');
  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes/new' });
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByLabel('노트 유형').selectOption('basic');
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, 'front', `${front} **bold**`);
  await fillField(page, 'back', back);

  if (isPhone) {
    await page.getByRole('tab', { name: '미리보기', exact: true }).click();
  }
  const preview = page.getByRole('region', { name: '카드 미리보기' });
  await expect(preview).toContainText(front, { timeout: 10_000 });
  await expect(preview).toContainText('앞면 → 뒷면');
  await expect(preview).toContainText('1장');
  if (isPhone) {
    await page.getByRole('tab', { name: '편집', exact: true }).click();
  }

  await saveNote(page);
  await expect(page.locator('#field-front')).toHaveValue('');
  const rows = await localRows<NoteRow>(page, 'note');
  const saved = rows.find((row) => row.fields.front?.includes(front));
  expect(saved).toBeTruthy();
  expect(saved?.fields.back).toBe(back);
  expect(saved?.deck_id).toBe(deckId);
  await expectNoHorizontalOverflow(page);
});

test('C7 unsaved page edits ask before browser back and keep values on cancel', async ({
  context
}) => {
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.locator('.notes-screen .head-actions a.primary').click();
  await expect(page).toHaveURL(/\/notes\/new$/);
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible();
  const value = unique('C7 unsaved back');
  await fillField(page, 'front', value);

  await page.goBack();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '저장하지 않은 변경' })).toBeVisible();
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/notes\/new$/);
  await expect(page.locator('#field-front')).toHaveValue(value);

  await page.goBack();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '나가기', exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
});

test('C7 dangerous delete dialog starts on cancel so Enter does not delete', async ({
  context
}) => {
  const deckId = await seedDeck({ name: unique('C7 Delete Guard Deck') });
  const front = unique('C7 delete guard note');
  const { noteId } = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'delete guard back' }
  });
  const page = await openWithSession(context, { path: `/notes/${noteId}` });
  await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('#field-front')).toHaveValue(front);

  await page.getByRole('button', { name: '노트 삭제', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '노트를 삭제할까요?' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible();
  const rows = await localRows<NoteRow>(page, 'note');
  expect(rows.find((row) => row.id === noteId)?.deleted_at).toBeNull();
});

test('C7 phone edit/preview tabs keep entered values', async ({ context }, testInfo) => {
  const page = await openWithSession(context, { path: '/notes/new' });
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const value = unique('C7 tab value');
  await fillField(page, 'front', value);
  const tablist = page.getByRole('tablist', { name: '편집/미리보기 전환' });

  if (testInfo.project.name.includes('phone')) {
    await expect(tablist).toBeVisible();
    await page.getByRole('tab', { name: '미리보기', exact: true }).click();
    await expect(page.getByRole('region', { name: '카드 미리보기' })).toBeVisible();
    await expect(page.locator('#field-front')).toBeHidden();
    await page.getByRole('tab', { name: '편집', exact: true }).click();
    await expect(page.locator('#field-front')).toHaveValue(value);
  } else {
    await expect(tablist).toBeHidden();
    await expect(page.locator('#field-front')).toHaveValue(value);
    await expect(page.getByRole('region', { name: '카드 미리보기' })).toBeVisible();
  }
  await expectNoHorizontalOverflow(page);
});
