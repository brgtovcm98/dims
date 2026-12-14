import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * M0 `(local)` 경로 시험 (docs/A 5절 M0, docs/A 8절, docs/J 2절).
 *
 * 앱 경로: /m0, /m0/next (`src/routes/(local)` 아래, ssr = false).
 * 1. 온라인에서 두 경로를 미리 방문한다.
 * 2. /m0에서 localhost `crypto.subtle` 결과가 `dims-m0`의 SHA-256과 같은지 확인한다.
 * 3. 네트워크를 끊고 링크로 두 경로를 왕복하며, 문서 재로드 없이 이동하는지 확인한다.
 *
 * 서버는 `playwright.config.ts`가 만든 임시 DATA_DIR로만 뜬다(운영 /data 미사용).
 * 검증하지 않는 것: 서비스 워커 오프라인 새로고침·앱 셸 캐시(M6),
 * 폰 실기 사설 HTTPS 접속의 `crypto.subtle`(이 시험은 localhost Chromium만 다룬다).
 */

// `printf 'dims-m0' | shasum -a 256`
const EXPECTED_DIMS_M0_SHA256 = '262f91efd65485dedff95ba90a9e9bdafb34492b4d397674e9bd701c92d736ee';

test('server uses an isolated temporary data directory', async ({ request }) => {
  const health = await request.get('/healthz');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ ok: true });

  const dataDir = process.env.E2E_DATA_DIR;
  if (!dataDir) {
    throw new Error('E2E_DATA_DIR must be injected by playwright.config.ts');
  }

  const resolved = resolve(dataDir);
  expect(resolved, 'E2E must never open the production /data directory').not.toBe(resolve('/data'));
  expect(resolved.startsWith(resolve(tmpdir()) + sep)).toBe(true);
  expect(
    existsSync(join(resolved, 'srs.db')),
    'the server must create srs.db inside the temporary DATA_DIR'
  ).toBe(true);
});

test('local routes navigate client-side after the network is blocked', async ({
  page,
  context
}) => {
  await test.step('pre-visit both local routes while online', async () => {
    const probe = await page.goto('/m0');
    expect(probe, '/m0 did not return a document response').not.toBeNull();
    expect(probe?.ok(), `/m0 returned HTTP ${probe?.status()}`).toBe(true);
    await expect(page.getByTestId('m0-title')).toHaveText('Dims M0 local probe');

    const next = await page.goto('/m0/next');
    expect(next, '/m0/next did not return a document response').not.toBeNull();
    expect(next?.ok(), `/m0/next returned HTTP ${next?.status()}`).toBe(true);
    await expect(page.getByTestId('m0-next-title')).toHaveText('Second local route');
  });

  await test.step('localhost crypto.subtle matches the dims-m0 digest', async () => {
    await page.goto('/m0');
    await expect(page.getByTestId('crypto-status')).toHaveText('ok');
    await expect(page.getByTestId('crypto-digest')).toHaveText(EXPECTED_DIMS_M0_SHA256);
  });

  await test.step('block the network and navigate /m0 -> /m0/next', async () => {
    await page.goto('/m0');
    await page.evaluate(() => {
      (window as Window & { __dimsE2eNoReload?: string }).__dimsE2eNoReload = 'client-navigation';
    });

    await context.setOffline(true);
    const networkReachable = await page.evaluate(async () => {
      try {
        await fetch('/healthz', { cache: 'no-store' });
        return true;
      } catch {
        return false;
      }
    });
    expect(networkReachable).toBe(false);

    await page.getByTestId('m0-next-link').click();
    await expect(page).toHaveURL(/\/m0\/next$/);
    await expect(page.getByTestId('m0-next-title')).toHaveText('Second local route');
    expect(
      await page.evaluate(
        () => (window as Window & { __dimsE2eNoReload?: string }).__dimsE2eNoReload
      ),
      'navigating to /m0/next must not reload the document while offline'
    ).toBe('client-navigation');
  });

  await test.step('navigate back to /m0 while still offline', async () => {
    await page.getByTestId('m0-back-link').click();
    await expect(page).toHaveURL(/\/m0$/);
    await expect(page.getByTestId('m0-title')).toHaveText('Dims M0 local probe');
    expect(
      await page.evaluate(
        () => (window as Window & { __dimsE2eNoReload?: string }).__dimsE2eNoReload
      ),
      'navigating back to /m0 must not reload the document while offline'
    ).toBe('client-navigation');
  });
});
