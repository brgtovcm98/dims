import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, test } from '@playwright/test';
import { openWithSession, waitForHome } from './helpers';

/**
 * `(local)` 오프라인 이동 시험 (docs/A 5절 M0, docs/A 8절, docs/J 2절).
 *
 * 실제 `(local)` 화면(`/`, `/notes`)을 사용한다.
 * 1. 로그인·로컬 사본이 준비된 화면에서 localhost `crypto.subtle` 결과가
 *    `dims-m0`의 SHA-256과 같은지 확인한다.
 * 2. 네트워크를 끊고 홈과 노트 목록 사이를 이동하며, 문서 재로드 없이
 *    클라이언트 이동이 되는지 확인한다.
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

test('local routes navigate client-side after the network is blocked', async ({ context }) => {
  const page = await openWithSession(context);
  await waitForHome(page);

  await test.step('localhost crypto.subtle matches the dims-m0 digest', async () => {
    const digest = await page.evaluate(async () => {
      if (!globalThis.crypto?.subtle) {
        throw new Error('crypto.subtle unavailable');
      }
      const bytes = new TextEncoder().encode('dims-m0');
      const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hash))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    });
    expect(digest).toBe(EXPECTED_DIMS_M0_SHA256);
  });

  const notesLink = page.getByRole('link', { name: /^검토 대기 \d+건$/ });
  const homeLink = page.getByRole('link', { name: '홈', exact: true });

  await test.step('pre-visit both local routes while online', async () => {
    await notesLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await homeLink.click();
    await waitForHome(page);
  });

  await test.step('block the network and navigate home -> notes', async () => {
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

    await notesLink.click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
      timeout: 20_000
    });
    expect(
      await page.evaluate(
        () => (window as Window & { __dimsE2eNoReload?: string }).__dimsE2eNoReload
      ),
      'navigating to /notes must not reload the document while offline'
    ).toBe('client-navigation');
  });

  await test.step('navigate back home while still offline', async () => {
    await homeLink.click();
    await expect(page).toHaveURL(/\/$/);
    await waitForHome(page);
    expect(
      await page.evaluate(
        () => (window as Window & { __dimsE2eNoReload?: string }).__dimsE2eNoReload
      ),
      'navigating back home must not reload the document while offline'
    ).toBe('client-navigation');
  });
});
