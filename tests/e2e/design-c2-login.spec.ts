import { expect, test } from '@playwright/test';
import { localRows, localSyncState, prepareLogin, TEST_PASSWORD, waitForHome } from './helpers';

test('P01 first login on a fresh device succeeds and completes the initial pull', async ({
  page
}) => {
  await prepareLogin(page);
  const before = await localRows<{ device_id?: string }>(page, 'sync_state');
  expect(before.some((row) => Boolean(row.device_id))).toBe(false);

  await page.getByLabel('비밀번호', { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
  await waitForHome(page);

  const state = await localSyncState(page);
  expect(state.device_id).not.toBe('');
  expect(state.device_id.startsWith('e2e-')).toBe(false);
  expect(state.server_epoch).not.toBe('');
});

test('P01 password visibility toggle keeps the value and aria-pressed', async ({
  page
}, testInfo) => {
  await prepareLogin(page);
  const input = page.getByLabel('비밀번호', { exact: true });
  await expect(input).toBeVisible();
  await input.fill('toggle-secret-value');

  const show = page.getByRole('button', { name: '비밀번호 보기' });
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  if (testInfo.project.name === 'phone-chromium') {
    await expect(show).toContainText('보기');
  }
  await show.click();

  const hide = page.getByRole('button', { name: '비밀번호 숨기기' });
  await expect(hide).toHaveAttribute('aria-pressed', 'true');
  if (testInfo.project.name === 'phone-chromium') {
    await expect(hide).toContainText('숨기기');
  }
  await expect(input).toHaveAttribute('type', 'text');
  await expect(input).toHaveValue('toggle-secret-value');

  await hide.click();
  await expect(page.getByRole('button', { name: '비밀번호 보기' })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await expect(input).toHaveAttribute('type', 'password');
  await expect(input).toHaveValue('toggle-secret-value');
});
