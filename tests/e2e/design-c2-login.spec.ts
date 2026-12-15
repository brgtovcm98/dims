import { expect, test } from '@playwright/test';
import { prepareLogin } from './helpers';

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
