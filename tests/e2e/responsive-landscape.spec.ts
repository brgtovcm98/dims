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
 * 가로로 돌린 폰(844×390)은 폭이 768px 이상이어도 기기 종류가 폰이므로
 * 아래쪽 탭 4개를 유지한다(docs/H 2절). 최소 레이아웃 검증만 한다.
 */
test('phone landscape 844×390: home, study and note list keep bottom tabs without overflow', async ({
  context
}) => {
  const deckName = unique('Landscape Deck');
  const front = unique('Landscape front');
  const deckId = await seedDeck({ name: deckName, groupName: unique('Landscape Group') });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'Landscape back' }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);

  await test.step('home', async () => {
    const bottomNav = page.locator('nav.bottom');
    await expect(bottomNav).toBeVisible();
    await expect(bottomNav.getByRole('link', { name: '홈', exact: true })).toBeVisible();
    await expect(page.locator('aside.sidebar')).toHaveCount(0);
    await expect(page.locator('tr.deck-row').filter({ hasText: deckName })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  await test.step('study', async () => {
    await page.getByRole('link', { name: deckName }).press('Enter');
    await expect(page).toHaveURL(new RegExp(`/study/${deckId}`));
    const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
    await expect(cardArea).toBeVisible({ timeout: 20_000 });
    await expect(cardArea).toContainText(front);
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '정답 보기', exact: true }).click();
    const rating = page.getByRole('button', { name: /^좋음/ });
    await expect(rating).toBeEnabled({ timeout: 10_000 });
    await expect(cardArea).toContainText('Landscape back');
    await expectNoHorizontalOverflow(page);

    await page.getByRole('button', { name: '나가기', exact: true }).click();
    await waitForHome(page);
  });

  await test.step('note list', async () => {
    const notesLink = page.locator('nav.bottom').getByRole('link', { name: /^노트/ });
    await notesLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(
      page.locator('tbody tr, ul.card-list li.note-card').filter({ hasText: front })
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('nav.bottom')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
