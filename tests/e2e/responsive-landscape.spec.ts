import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  openWithSession,
  revealNoteRow,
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
    await expect(page.locator('html')).toHaveAttribute('data-device', 'phone');
    const todayBox = await page.locator('.today-card').boundingBox();
    const tableBox = await page.locator('.deck-table').boundingBox();
    expect(todayBox?.width ?? 0).toBeCloseTo(240, 0);
    expect(tableBox?.x ?? 0).toBeGreaterThan((todayBox?.x ?? 0) + (todayBox?.width ?? 0));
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
    const notesLink = page.locator('nav.bottom').getByRole('link', { name: /^검토 대기/ });
    await notesLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(await revealNoteRow(page, front)).toBeVisible();
    await expect(page.locator('ul.card-list')).toBeVisible();
    await expect(page.locator('table')).toHaveCount(0);
    await expect(page.locator('nav.bottom')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  await test.step('phone body screens stay on mobile rules in landscape', async () => {
    await page.goto('/note-types');
    await expect(page).toHaveURL(/\/settings\?tab=types$/);
    await expect(page.locator('.settings-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.list-actions .mobile-create')).toBeVisible();
    await expect(page.locator('header.mobile-header')).toBeVisible();
    await expect(page.locator('nav.bottom')).toBeVisible();
    await expect(page.locator('.types-page h1')).toHaveCount(0);
    const tabsBox = await page.locator('.settings-page [role="tablist"]').boundingBox();
    const sectionHeadBox = await page
      .locator('.types-page .type-section .section-head')
      .first()
      .boundingBox();
    const createBox = await page.locator('.types-page .list-actions .mobile-create').boundingBox();
    expect(sectionHeadBox!.x).toBeCloseTo(tabsBox!.x, 0);
    expect(createBox!.x + createBox!.width).toBeCloseTo(tabsBox!.x + tabsBox!.width, 0);
    await expectNoHorizontalOverflow(page);

    await page.goto('/note-types/basic');
    await expect(page.locator('.top-bar')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: '카드 템플릿', exact: true }).click();
    await expect(page.locator('.blocks-layout')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.mobile-toggle')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto('/settings');
    await expect(page.locator('.settings-page')).toBeVisible({ timeout: 20_000 });
    const settingsTabs = page.locator('.tabs button');
    await expect(settingsTabs.first()).toHaveCSS('min-height', '44px');
    await expectNoHorizontalOverflow(page);

    await page.goto('/import');
    await expect(page.locator('.import-screen')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.mobile-only').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto(`/study/${deckId}`);
    const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
    await expect(cardArea).toBeVisible({ timeout: 20_000 });
    await page.locator('.study-header button[aria-label="더보기"]').click();
    await expect(page.locator('.menu-item').first()).toHaveCSS('min-height', '44px');
    await page.keyboard.press('Escape');
    await page.locator('.edit-button').first().click();
    const editor = page.locator('.editor.study');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(editor).toHaveClass(/sheet/);
    const editorBox = await editor.boundingBox();
    expect(editorBox?.width ?? 0).toBe(844);
    await expectNoHorizontalOverflow(page);
  });
});
