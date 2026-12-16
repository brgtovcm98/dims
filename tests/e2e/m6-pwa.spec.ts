import { expect, test, type Page } from '@playwright/test';
import { goOffline, goOnline, openWithSession, removeServerBackups, waitForHome } from './helpers';

async function setLocalLastBackupAt(page: Page, value: number | null): Promise<void> {
  await page.evaluate(async (lastBackupAt) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('sync_state', 'readwrite');
        const store = tx.objectStore('sync_state');
        const read = store.get('singleton');
        read.onsuccess = () => {
          store.put({ ...(read.result ?? {}), id: 'singleton', last_backup_at: lastBackupAt });
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, value);
}

test('M6 PWA: service worker registers, precaches the shell and opens (local) routes offline without caching API/media', async ({
  context
}) => {
  const page = await openWithSession(context);
  await waitForHome(page);

  const registration = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return null;
    const ready = await navigator.serviceWorker.ready;
    return { active: Boolean(ready.active), scope: ready.scope };
  });
  expect(registration).not.toBeNull();
  expect(registration?.active).toBe(true);
  expect(registration?.scope).toMatch(/\/$/);

  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload();
    await waitForHome(page);
  }
  await expect
    .poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);

  const cacheInfo = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('dims-shell-'));
    const paths: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        paths.push(new URL(request.url).pathname);
      }
    }
    return { names, paths };
  });
  expect(cacheInfo.names).toHaveLength(1);
  expect(cacheInfo.paths).toContain('/manifest.webmanifest');
  expect(cacheInfo.paths).toContain('/icons/icon-192.png');
  expect(cacheInfo.paths.some((path) => path.startsWith('/_app/immutable/'))).toBe(true);
  expect(cacheInfo.paths.some((path) => path.startsWith('/api/'))).toBe(false);
  expect(cacheInfo.paths.some((path) => path.startsWith('/mcp'))).toBe(false);
  expect(cacheInfo.paths.some((path) => path.startsWith('/media/'))).toBe(false);

  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });

  await context.setOffline(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });

  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });

  await page.goto('/import');
  await expect(
    page.getByRole('heading', { name: '인터넷에 연결되면 사용할 수 있습니다', exact: true })
  ).toBeVisible({ timeout: 20_000 });

  const apiReachable = await page.evaluate(async () => {
    try {
      const response = await fetch('/api/v1/ops/status', { cache: 'no-store' });
      return response.status;
    } catch {
      return 'network-error';
    }
  });
  expect(apiReachable).toBe('network-error');
});

test('M6 C8: backup warning shows for missing/old backups online and hides offline', async ({
  context
}) => {
  removeServerBackups();
  const page = await openWithSession(context);
  await waitForHome(page);

  await expect(page.getByText('백업을 확인하세요', { exact: true })).toBeVisible();
  await expect(page.getByText('아직 백업 기록이 없습니다.')).toBeVisible();
  const link = page.getByRole('link', { name: '데이터·백업', exact: true });
  await expect(link).toHaveAttribute('href', '/settings?tab=data');

  await goOffline(context, page);
  await expect(page.getByText('백업을 확인하세요', { exact: true })).toBeHidden();
  await goOnline(context, page);
  await expect(page.getByText('백업을 확인하세요', { exact: true })).toBeVisible();

  await context.route('**/api/v1/sync/pull*', (route) => route.abort());
  try {
    const stale = Date.now() - 37 * 60 * 60 * 1000;
    await setLocalLastBackupAt(page, stale);
    await page.reload();
    await waitForHome(page);
    await expect(page.getByText('백업을 확인하세요', { exact: true })).toBeVisible();
    await expect(page.getByText('마지막 백업이 36시간 넘게 지났습니다.')).toBeVisible();

    await setLocalLastBackupAt(page, Date.now());
    await page.reload();
    await waitForHome(page);
    await expect(page.getByText('백업을 확인하세요', { exact: true })).toBeHidden();
  } finally {
    await context.unroute('**/api/v1/sync/pull*');
  }
});

test('M6 C2: a waiting service worker shows the update banner and applies only on user action', async ({
  context
}) => {
  await context.addInitScript(() => {
    const state = window as unknown as {
      __dimsSwMessages: unknown[];
      __dimsSwControllerListeners: Array<() => void>;
    };
    state.__dimsSwMessages = [];
    state.__dimsSwControllerListeners = [];
    const waiting = {
      postMessage(message: unknown) {
        state.__dimsSwMessages.push(message);
      }
    };
    const registration = {
      waiting,
      installing: null,
      active: {},
      addEventListener() {},
      update: async () => undefined
    };
    const fake = {
      controller: {},
      addEventListener(type: string, listener: () => void) {
        if (type === 'controllerchange') state.__dimsSwControllerListeners.push(listener);
      },
      register: async () => registration,
      getRegistration: async () => registration,
      ready: Promise.resolve(registration)
    };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: fake });
  });

  const page = await openWithSession(context);
  await waitForHome(page);

  await expect(
    page.getByText('새 버전이 준비되었습니다. 새로고침하여 업데이트하세요.', { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '먼저 동기화', exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { __dimsSwMessages: unknown[] }).__dimsSwMessages
    )
  ).toEqual([]);

  await context.route('**/api/v1/sync/push', (route) => route.abort());
  const deckName = `C2 Outbox Deck ${Date.now()}`;
  await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
  await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
  const pendingBanner = page.getByText(
    '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요. (미전송 1건 · 먼저 동기화 권장)',
    { exact: true }
  );
  await expect(pendingBanner).toBeVisible({ timeout: 15_000 });
  const syncFirst = page.getByRole('button', { name: '먼저 동기화', exact: true });
  await expect(syncFirst).toBeVisible();

  await context.unroute('**/api/v1/sync/push');
  await syncFirst.click();
  await expect(
    page.getByText('새 버전이 준비되었습니다. 새로고침하여 업데이트하세요.', { exact: true })
  ).toBeVisible({ timeout: 20_000 });
  await expect(syncFirst).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { __dimsSwMessages: unknown[] }).__dimsSwMessages
    )
  ).toEqual([]);

  await page.getByRole('button', { name: '새로고침', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __dimsSwMessages: unknown[] }).__dimsSwMessages)
    )
    .toEqual([{ type: 'SKIP_WAITING' }]);
});

test('M6 D09: P07 install guide offers install guidance and persists storage with a result', async ({
  context
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 1024, quota: 4096 }),
        persisted: async () => false,
        persist: async () => true
      }
    });
  });

  const page = await openWithSession(context, { path: '/settings?tab=devices' });
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const card = page.locator('#install-guide');
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByRole('heading', { name: '앱 설치', exact: true })).toBeVisible();
  await expect(card.getByText('지속 저장 미요청')).toBeVisible();

  const installLink = page.getByRole('link', { name: '설치 안내', exact: true });
  await expect(installLink.first()).toBeVisible();
  await expect(installLink.first()).toHaveAttribute('href', '/settings?tab=devices#install-guide');

  await card.getByRole('button', { name: '지속 저장 요청', exact: true }).click();
  await expect(card.getByText('지속 저장을 허용했습니다.')).toBeVisible();
  await expect(card.getByText('지속 저장 사용 중')).toBeVisible();
});
