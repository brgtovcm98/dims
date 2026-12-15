import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, goOffline, openWithSession, unique } from './helpers';

test('C4 426 modal shows preserved local data from the real outbox', async ({ context }) => {
  const page = await openWithSession(context);
  await expect(page.getByRole('heading', { name: '무엇을 공부할까요?', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await goOffline(context, page);

  const deckName = unique('C4 Deck');
  await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
  await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
  await expect(page.getByRole('link', { name: deckName })).toBeVisible({ timeout: 10_000 });

  await page.route('**/api/v1/sync/push', async (route) => {
    await route.fulfill({
      status: 426,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'upgrade_required', message: 'Protocol mismatch' }
      })
    });
  });
  await context.setOffline(false);

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator('.chip')).toHaveText('426 · 프로토콜 업데이트 필요');
  await expect(dialog.getByRole('heading', { name: '앱 업데이트가 필요합니다' })).toBeVisible();
  await expect(dialog.locator('.preserved')).toHaveText(
    '보존되는 로컬 데이터: 미전송 변경 1건 · 미디어 0개'
  );
  await expect(dialog.getByRole('button', { name: '지금 새로고침하여 업데이트' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('C7 offline entry on /import shows the online-required card', async ({
  context
}, testInfo) => {
  const page = await openWithSession(context, { path: '/import' });
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await goOffline(context, page);

  await expect(
    page.getByRole('heading', { name: '인터넷에 연결되면 사용할 수 있습니다', exact: true })
  ).toBeVisible();
  await expect(page.locator('.chip')).toHaveText('오프라인 · 온라인 전용');
  await expect(page.getByRole('link', { name: '홈으로', exact: true })).toHaveAttribute(
    'href',
    '/'
  );
  await expect(page.getByRole('button', { name: '연결 다시 확인', exact: true })).toBeVisible();
  const help = page.getByText('오프라인 가능 화면: 홈, 학습, 노트 목록·편집, 설정(일반·학습)');
  const strip = page.locator('.offline-strip');
  if (testInfo.project.name === 'phone-chromium') {
    await expect(help).toBeHidden();
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('오프라인');
  } else {
    await expect(help).toBeVisible();
    await expect(strip).toBeHidden();
  }
  await expectNoHorizontalOverflow(page);
});
