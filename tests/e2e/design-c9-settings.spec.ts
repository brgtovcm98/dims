import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  goOffline,
  openWithSession,
  removeServerBackups,
  resetServerSettings,
  unique,
  waitForHome
} from './helpers';

test.beforeEach(async () => {
  await resetServerSettings();
});

test.afterEach(async () => {
  await resetServerSettings();
});

test('P07 general settings save works with the compact segmented rows', async ({ context }) => {
  const page = await openWithSession(context, { path: '/settings' });
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByLabel('시간대')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.sub')).toHaveCount(0);

  await page.getByRole('radio', { name: '자주', exact: true }).check();
  await page.getByLabel('일일 신규 한도').fill('37');
  await page.getByLabel('일일 복습 한도').fill('210');
  await page.getByLabel('시간대').fill('UTC');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('저장하지 않은 변경이 있습니다.')).toBeHidden({ timeout: 10_000 });

  await page.reload();
  await expect(page.getByLabel('시간대')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('radio', { name: '자주', exact: true })).toBeChecked();
  await expect(page.getByLabel('일일 신규 한도')).toHaveValue('37');
  await expect(page.getByLabel('일일 복습 한도')).toHaveValue('210');
  await expect(page.getByLabel('시간대')).toHaveValue('UTC');
  await expectNoHorizontalOverflow(page);
});

test('P07 D05 reset shows the pending-changes warning variant', async ({ context }) => {
  const page = await openWithSession(context);
  await waitForHome(page);
  await goOffline(context, page);

  const deckName = unique('C9 D05 Deck');
  await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
  await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
  await expect(page.getByRole('link', { name: deckName })).toBeVisible({ timeout: 10_000 });

  await context.route('**/api/v1/sync/**', (route) => route.abort());
  await context.setOffline(false);
  await page.goto('/settings?tab=devices');
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const reset = page.getByRole('button', { name: '이 기기 초기화', exact: true });
  await expect(reset).toBeEnabled({ timeout: 10_000 });
  await reset.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('주의 · 미전송 데이터 있음');
  await expect(dialog.getByRole('heading', { name: '이 기기를 초기화할까요?' })).toBeVisible();
  await expect(dialog).toContainText('미전송 변경 1건 · 미디어 0개 (초기화 시 이 기기에서 삭제됨)');
  await expect(dialog.getByRole('button', { name: '먼저 동기화', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '그래도 초기화', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('P07 data tab connects ops status and avoids internal milestone names', async ({
  context
}) => {
  removeServerBackups();
  const page = await openWithSession(context, { path: '/settings?tab=data' });
  await expect(page.getByRole('heading', { name: 'CSV / TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const data = page.getByRole('tab', { name: '데이터·백업' });
  await expect(data).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByRole('heading', { name: '자동 백업 및 저장소 용량', exact: true })
  ).toBeVisible();
  await expect(page.getByText('마지막 백업', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('백업 기록 없음')).toBeVisible();
  await expect(page.getByRole('link', { name: '전체 JSON 내보내기' })).toBeVisible();
  await expect(page.getByText('서버 복구 절차 안내')).toBeVisible();
  const exportResponse = await page.request.get('/api/v1/export');
  expect(exportResponse.status()).toBe(200);
  expect(exportResponse.headers()['content-disposition']).toContain('dims-export.json');
  await expect(page.locator('main')).not.toContainText(/M4|M6/);
  await expect(page.locator('main')).not.toContainText('준비 중');
});
