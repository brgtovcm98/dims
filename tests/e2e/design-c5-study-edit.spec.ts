import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  fillField,
  localRows,
  openWithSession,
  seedDeck,
  seedNote,
  unique
} from './helpers';

test('C5 D06 study edit: E/panel and phone sheet save an edit and rerender the card', async ({
  context
}, testInfo) => {
  const isPhone = testInfo.project.name.includes('phone');
  const deckName = unique('C5 Deck');
  const deckId = await seedDeck({ name: deckName, groupName: 'C5 Group' });
  const front = unique('C5 front');
  const back = unique('C5 back');
  const updated = `${front} edited`;
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back },
    tags: ['c5-tag']
  });

  const page = await openWithSession(context, { path: `/study/${deckId}` });
  const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
  await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('button', { name: '정답 보기', exact: true }).click();
  await expect(cardArea).toContainText(front);
  await expect(cardArea).toContainText(back);
  await expect(page.getByRole('button', { name: /^좋음/ })).toBeEnabled({ timeout: 10_000 });

  if (isPhone) {
    await page.getByRole('button', { name: '편집', exact: true }).click();
  } else {
    await page.keyboard.press('e');
  }
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(dialog.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible();
  if (isPhone) {
    await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: '저장', exact: true })).toBeVisible();
  } else {
    await expect(dialog.getByText('단축키 E', { exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole('tab', { name: '편집', exact: true })).toBeVisible();
  await expect(dialog.getByRole('tab', { name: '미리보기', exact: true })).toBeVisible();
  await expect(dialog).toContainText('유형: 기본 (고정)');
  await expect(dialog).toContainText(`덱: C5 Group / ${deckName}`);
  await expect(dialog).toContainText('c5-tag');
  await expect(
    dialog.getByRole('button', { name: '미디어 첨부 (≤20MB)', exact: true })
  ).toBeVisible();
  await expect(dialog).toContainText('연결된 카드 1장');
  await expect(dialog).toContainText('닫으면 현재 카드를 다시 렌더링합니다.');

  await dialog.getByRole('tab', { name: '미리보기', exact: true }).click();
  await expect(dialog.getByRole('region', { name: '카드 미리보기' })).toContainText(front);
  await dialog.getByRole('tab', { name: '편집', exact: true }).click();

  await fillField(page, 'front', updated);
  if (isPhone) {
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
  } else {
    await dialog.getByRole('button', { name: '저장 후 돌아가기', exact: true }).click();
  }
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect(cardArea).toContainText(updated, { timeout: 10_000 });
  await expect(cardArea).toContainText(back);
  const notes = await localRows<{ fields: { front?: string } }>(page, 'note');
  expect(notes.some((note) => note.fields.front === updated)).toBe(true);
  await expectNoHorizontalOverflow(page);
});

test('C5 D06 study edit: Space and 1 do not rate while the panel is open', async ({
  context
}, testInfo) => {
  const deckId = await seedDeck({ name: unique('C5 Keys Deck') });
  const front = unique('C5 keys front');
  const back = unique('C5 keys back');
  await seedNote({ deckId, notetype: 'basic', fields: { front, back } });
  const isPhone = testInfo.project.name.includes('phone');

  const page = await openWithSession(context, { path: `/study/${deckId}` });
  const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
  await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible({
    timeout: 20_000
  });
  if (isPhone) {
    await page.getByRole('button', { name: '편집', exact: true }).click();
  } else {
    await page.keyboard.press('e');
  }
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#field-front')).toBeVisible();

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const logCountBefore = (await localRows(page, 'review_log')).length;
  await page.keyboard.press(' ');
  await page.keyboard.press('1');
  // Negative assertion: observe that the ignored keys write no review log.
  await page.waitForTimeout(400);
  expect(await localRows(page, 'review_log')).toHaveLength(logCountBefore);

  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible();
  await expect(cardArea).not.toContainText(back);
  await expectNoHorizontalOverflow(page);
});
