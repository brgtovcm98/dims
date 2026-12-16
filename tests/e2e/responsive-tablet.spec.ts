import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  openWithSession,
  seedDeck,
  seedNote,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

/**
 * 768px 태블릿 폭은 H 2절의 기준 폭이며, P04의 표·오른쪽 상세 패널
 * 기준(`min-width: 768px`)과 맞닿는 경계다. 최소 레이아웃 검증만 한다.
 */
test('tablet 768px: home, study and note list avoid overflow and keep the detail panel transition', async ({
  context
}) => {
  const deckName = unique('Tablet Deck');
  const front = unique('Tablet front');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'Tablet back' }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);

  await test.step('home', async () => {
    await expect(page.locator('aside.sidebar')).toBeVisible();
    await expect(page.locator('nav.bottom')).toHaveCount(0);
    await expect(page.locator('tr.deck-row').filter({ hasText: deckName })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  await test.step('study', async () => {
    await page.goto(`/study/${deckId}`);
    const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
    await expect(cardArea).toBeVisible({ timeout: 20_000 });
    await expect(cardArea).toContainText(front);
    await expect(page.locator('.breadcrumb .crumb-deck')).toHaveText(deckName);
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '정답 보기', exact: true }).click();
    const rating = page.getByRole('button', { name: /^좋음/ });
    await expect(rating).toBeEnabled({ timeout: 10_000 });
    await expect(cardArea).toContainText('Tablet back');
    await expectNoHorizontalOverflow(page);
  });

  await test.step('note list and detail panel', async () => {
    await page.goto('/notes');
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(page.locator('table')).toBeVisible();
    await expect(page.locator('ul.card-list')).toHaveCount(0);
    const row = page.locator('tbody tr').filter({ hasText: front });
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expectNoHorizontalOverflow(page);

    await row.getByRole('link', { name: front, exact: true }).click();
    const panel = page.getByRole('complementary', { name: '노트 편집' });
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/notes$/);
    await expect(panel.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible();
    await expect(panel.locator('#field-front')).toHaveValue(front);
    await expectNoHorizontalOverflow(page);

    await panel.getByRole('button', { name: '편집 닫기' }).click();
    await expect(panel).toBeHidden();
  });
});
