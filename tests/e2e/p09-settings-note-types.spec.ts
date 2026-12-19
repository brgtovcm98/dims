import { expect, test, type Page } from '@playwright/test';
import { expectNoHorizontalOverflow, openWithSession, waitForHome } from './helpers';

async function expectTypesListAlignment(page: Page, checkPhoneButton: boolean): Promise<void> {
  const tabsBox = await page.locator('.settings-page [role="tablist"]').boundingBox();
  const actionsBox = await page.locator('.types-page .list-actions').boundingBox();
  const sectionHeadBox = await page
    .locator('.types-page .type-section')
    .first()
    .locator('.section-head')
    .boundingBox();
  expect(tabsBox).not.toBeNull();
  expect(actionsBox).not.toBeNull();
  expect(sectionHeadBox).not.toBeNull();
  expect(actionsBox!.x).toBeCloseTo(tabsBox!.x, 0);
  expect(sectionHeadBox!.x).toBeCloseTo(tabsBox!.x, 0);
  expect(sectionHeadBox!.x + sectionHeadBox!.width).toBeCloseTo(tabsBox!.x + tabsBox!.width, 0);
  if (checkPhoneButton) {
    const createBox = await page.locator('.types-page .list-actions .mobile-create').boundingBox();
    expect(createBox).not.toBeNull();
    expect(createBox!.x + createBox!.width).toBeCloseTo(tabsBox!.x + tabsBox!.width, 0);
  }
}

test('P09 settings note types tab: /note-types redirects, phone chrome matches settings, edit hides chrome, offline works', async ({
  context
}) => {
  test.setTimeout(90_000);
  const isPhone = test.info().project.name.includes('phone');
  const page = await openWithSession(context);
  await waitForHome(page);

  const ready = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return null;
    const registration = await navigator.serviceWorker.ready;
    return { active: Boolean(registration.active), scope: registration.scope };
  });
  expect(ready).not.toBeNull();
  expect(ready?.active).toBe(true);
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload();
    await waitForHome(page);
  }
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);

  await test.step('redirects /note-types to the settings note types tab with the list visible', async () => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
      timeout: 20_000
    });
    if (isPhone) {
      await expect(page.locator('header.mobile-header')).toBeVisible();
      await expect(page.locator('nav.bottom')).toBeVisible();
    }

    await page.goto('/note-types');
    await expect(page).toHaveURL(/\/settings\?tab=types$/);
    await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.locator('section[aria-label="사용자 정의"]')).toBeVisible();
    await expect(page.locator('section[aria-label="기본 제공"]')).toBeVisible();
    await expect(page.locator('section[aria-label="기본 제공"] .builtin-row')).toHaveCount(4);
    await expect(page.locator('.types-page h1')).toHaveCount(0);
    await expect(page.locator('.mobile-top')).toHaveCount(0);
    await expect(page.locator('.back-settings')).toHaveCount(0);
    await expectTypesListAlignment(page, isPhone);

    if (isPhone) {
      await expect(page.locator('header.mobile-header')).toBeVisible();
      await expect(page.locator('nav.bottom')).toBeVisible();
      await expect(
        page.locator('nav.bottom').getByRole('link', { name: '설정', exact: true })
      ).toHaveAttribute('aria-current', 'page');
    } else {
      await expect(
        page.locator('aside.sidebar').getByRole('link', { name: '설정', exact: true })
      ).toHaveAttribute('aria-current', 'page');
    }
    await expectNoHorizontalOverflow(page);
  });

  await test.step('edit sub-screen stays full screen and hides phone chrome', async () => {
    await page.goto('/note-types/new');
    await expect(page).toHaveURL(/\/note-types\/new$/);
    await expect(page.getByRole('heading', { name: '새 노트 유형', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(page.locator('.top-bar')).toBeVisible();
    if (isPhone) {
      await expect(page.locator('header.mobile-header')).toHaveCount(0);
      await expect(page.locator('nav.bottom')).toHaveCount(0);
    } else {
      await expect(
        page.locator('aside.sidebar').getByRole('link', { name: '설정', exact: true })
      ).toHaveAttribute('aria-current', 'page');
    }
    await expectNoHorizontalOverflow(page);
  });

  await test.step('offline direct navigation to /note-types redirects and shows the list from the local copy', async () => {
    await context.setOffline(true);
    try {
      const networkReachable = await page.evaluate(async () => {
        try {
          await fetch('/healthz', { cache: 'no-store' });
          return true;
        } catch {
          return false;
        }
      });
      expect(networkReachable).toBe(false);

      await page.goto('/note-types');
      await expect(page).toHaveURL(/\/settings\?tab=types$/);
      await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
        timeout: 20_000
      });
      await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(page.locator('section[aria-label="사용자 정의"]')).toBeVisible();
      await expect(page.locator('section[aria-label="기본 제공"]')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    } finally {
      await context.setOffline(false);
    }
  });
});
