import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  openMoreMenu,
  openWithSession,
  seedDeck,
  seedNote,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

test('C4 study: header, remaining line, D07 help and completion card', async ({ context }) => {
  const groupName = unique('C4 Group');
  const deckName = unique('C4 Deck');
  const deckId = await seedDeck({ name: deckName, groupName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: unique('C4 front'), back: 'C4 back' }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);
  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(new RegExp(`/study/${deckId}`));

  const isPhone = test.info().project.name.includes('phone');
  await expect(page.locator('.breadcrumb .crumb-deck')).toHaveText(deckName);
  if (isPhone) {
    await expect(page.locator('.breadcrumb .crumb-group')).toBeHidden();
    await expect(page.locator('.sync-status')).toBeHidden();
  } else {
    await expect(page.locator('.breadcrumb .crumb-group')).toHaveText(groupName);
    await expect(page.locator('.sync-status')).toBeVisible();
    await expect(page.locator('.sync-status')).toContainText('동기화 완료');
  }
  await expect(page.getByRole('button', { name: '편집', exact: true })).toBeVisible();

  const remaining = page.locator('.remaining-row');
  await expect(remaining).toContainText('남은 카드');
  await expect(remaining).toContainText('1장');
  await expect(remaining).toContainText('신규');
  await expect(remaining).toContainText('학습 중');
  await expect(remaining).toContainText('복습');

  await page.getByRole('button', { name: '정답 보기', exact: true }).click();
  await expect(page.getByRole('button', { name: /^쉬움/ })).toBeEnabled({ timeout: 10_000 });

  if (isPhone) {
    await openMoreMenu(page);
    const menu = page.locator('.menu-pop');
    await expect(menu).toContainText('되돌리기');
    await expect(menu).toContainText('카드 매장');
    await expect(menu).toContainText('노트 매장');
    await expect(menu).toContainText('보류');
    await expect(menu).toContainText('평가 도움말');
    await expect(menu).not.toContainText('노트 편집');
    await page.getByRole('menuitem', { name: '평가 도움말', exact: true }).click();
  } else {
    await page.locator('.help-link').click();
  }

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.chip')).toHaveText('단축키 1–4 · FSRS 평가 기준');
  await expect(dialog.getByRole('heading', { name: '어떻게 평가해야 할까요?' })).toBeVisible();
  await expect(dialog.locator('.warning')).toContainText('반드시 다시(Again)');
  await expect(dialog.locator('.grade')).toHaveCount(4);
  await expect(dialog.getByRole('button', { name: '확인', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '닫기', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: '확인', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: /^쉬움/ }).click();
  await expect(page.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();
  const completion = page.locator('.completion-card');
  await expect(completion).toContainText(`${deckName} 덱의 오늘 학습을 마쳤습니다.`);
  const cells = (await completion.locator('.completion-stats > div').allInnerTexts()).map((cell) =>
    cell.replace(/\s+/g, ' ').trim()
  );
  expect(cells[0]).toMatch(/^학습한 카드 [1-9]\d*장$/);
  expect(cells[1]).toMatch(/^학습 시간 (.+)$/);
  expect(cells[2]).toMatch(/^다시 \d+장$/);

  const limits = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ newPerDay: number; reviewsPerDay: number }>((resolve, reject) => {
        const tx = db.transaction('settings', 'readonly');
        const request = tx.objectStore('settings').get('singleton');
        request.onsuccess = () => {
          const row = request.result as { new_per_day: number; reviews_per_day: number };
          resolve({ newPerDay: row.new_per_day, reviewsPerDay: row.reviews_per_day });
        };
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
  await expect(completion.locator('.limit-chip')).toHaveText(
    `오늘 일일 한도 · 신규 ${limits.newPerDay}장 / 복습 ${limits.reviewsPerDay}장 범위 내 완료`
  );
  await expect(completion.getByRole('button', { name: '홈으로', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
