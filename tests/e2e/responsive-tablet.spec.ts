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
    const todayCard = page.locator('.today-card');
    await expect
      .poll(() =>
        todayCard.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      )
      .toBe(2);
    const titleBox = await page.locator('.today-head h1').boundingBox();
    expect(titleBox?.height ?? 0).toBeLessThan(60);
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
    const row = await revealNoteRow(page, front);
    await expect(row).toBeVisible();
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

  await test.step('note type list and block template tablet layout', async () => {
    await page.goto('/note-types');
    await expect(page).toHaveURL(/\/settings\?tab=types$/);
    await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    const builtinDesc = page.locator('.builtin-desc').first();
    await expect(builtinDesc).toBeVisible({ timeout: 20_000 });
    const tabsBox = await page.locator('.settings-page [role="tablist"]').boundingBox();
    const sectionHeadBox = await page
      .locator('.types-page .type-section .section-head')
      .first()
      .boundingBox();
    expect(sectionHeadBox!.x).toBeCloseTo(tabsBox!.x, 0);
    const descBox = await builtinDesc.boundingBox();
    expect(descBox?.width ?? 0).toBeGreaterThan(200);
    expect(descBox?.height ?? 0).toBeLessThan(40);
    const copyButton = page.locator('.copy-action').first();
    const copyBox = await copyButton.boundingBox();
    expect((copyBox?.x ?? 0) + (copyBox?.width ?? 0)).toBeLessThanOrEqual(768);
    await expectNoHorizontalOverflow(page);

    await page.goto('/note-types/basic');
    await expect(page.locator('.top-bar')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: '카드 템플릿', exact: true }).click();
    const layout = page.locator('.blocks-layout');
    await expect(layout).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(() =>
        layout.evaluate((el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length)
      )
      .toBe(1);
    await expect(page.locator('.palette-pane')).toBeVisible();
    await expect(page.locator('.editor-pane')).toBeVisible();
    await expect(page.locator('.preview-pane')).toBeVisible();
    const previewBox = await page.locator('.preview-pane').boundingBox();
    expect((previewBox?.x ?? 0) + (previewBox?.width ?? 0)).toBeLessThanOrEqual(768);
    await expectNoHorizontalOverflow(page);
  });

  await test.step('note editor tablet single column', async () => {
    await page.goto('/notes/new');
    await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(page.locator('#field-front')).toBeVisible();
    const editorBody = page.locator('.editor:not(.panel) .editor-body');
    await expect
      .poll(() =>
        editorBody.evaluate(
          (el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length
        )
      )
      .toBe(1);
    const paneBox = await page.locator('.editor:not(.panel) .editor-pane').boundingBox();
    const previewBox = await page.locator('.editor:not(.panel) .preview-pane').boundingBox();
    expect(previewBox?.y ?? 0).toBeGreaterThanOrEqual((paneBox?.y ?? 0) + (paneBox?.height ?? 0));
    expect(previewBox?.x ?? 0).toBeLessThanOrEqual((paneBox?.x ?? 0) + 1);

    const formGrid = page.locator('.form-grid.page');
    await expect
      .poll(() =>
        formGrid.evaluate(
          (el) => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length
        )
      )
      .toBe(2);
    const typeLabelBox = await formGrid.locator('.label-row label').boundingBox();
    expect(typeLabelBox?.height ?? 0).toBeLessThan(30);
    const deckLabelBox = await formGrid.locator('.deck-field > label').boundingBox();
    expect(deckLabelBox?.height ?? 0).toBeLessThan(30);

    const toolbar = page.locator('.format-toolbar');
    await expect(toolbar).toBeVisible();
    expect(await toolbar.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
    await expectNoHorizontalOverflow(page);
  });
});
