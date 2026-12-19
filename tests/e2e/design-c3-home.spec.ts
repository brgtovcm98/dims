import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  openWithSession,
  seedDeck,
  seedNote,
  unique,
  waitForHome
} from './helpers';

test('C3 group menu renames a group and the table collapses/expands', async ({ context }) => {
  const groupName = unique('C3 Group');
  const renamed = unique('C3 Renamed');
  const deckName = unique('C3 Deck');
  await seedDeck({ name: deckName, groupName });
  const page = await openWithSession(context);
  await waitForHome(page);

  const groupRow = page.locator('tr.group-row').filter({ hasText: groupName });
  await expect(groupRow).toBeVisible({ timeout: 20_000 });
  const toggle = groupRow.locator('button.group-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('link', { name: deckName })).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: deckName })).toBeVisible();

  await groupRow.getByRole('button', { name: `${groupName} 그룹 메뉴` }).click();
  await page.getByRole('menuitem', { name: '그룹 이름 변경' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '그룹 이름 변경' })).toBeVisible();
  await dialog.getByLabel('새 그룹 이름').fill(renamed);
  await dialog.getByRole('button', { name: '저장', exact: true }).click();

  await expect(page.locator('tr.group-row').filter({ hasText: renamed })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.locator('tr.group-row').filter({ hasText: groupName })).toHaveCount(0);
  await expect(page.getByRole('link', { name: deckName })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('C3 deck delete dialog shows the real note and card counts', async ({ context }) => {
  const groupName = unique('C3 Delete Group');
  const deckName = unique('C3 Delete Deck');
  const deckId = await seedDeck({ name: deckName, groupName });
  const first = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: unique('C3 front 1'), back: 'back 1' }
  });
  const second = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: unique('C3 front 2'), back: 'back 2' }
  });
  const expectedCards = first.cardIds.length + second.cardIds.length;

  const page = await openWithSession(context);
  await waitForHome(page);
  const deckRow = page.locator('tr.deck-row').filter({ hasText: deckName });
  await expect(deckRow).toBeVisible({ timeout: 20_000 });
  await deckRow.getByRole('button', { name: `${deckName} 덱 메뉴` }).click();
  await deckRow.getByRole('menuitem', { name: '덱 삭제', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '덱을 삭제할까요?' })).toBeVisible();
  await expect(dialog.locator('.path')).toHaveText(`${groupName} / ${deckName}`);
  const stats = dialog.locator('.stats');
  await expect(stats).toContainText('삭제할 노트');
  await expect(stats).toContainText('2개');
  await expect(stats).toContainText('삭제할 카드');
  await expect(stats).toContainText(`${expectedCards}장`);
  await expect(dialog.locator('.warning')).toHaveText(
    '덱에 포함된 노트와 카드가 모두 삭제됩니다. 복구할 수 없습니다.'
  );
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '덱 삭제', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(deckRow).toBeVisible();
});
