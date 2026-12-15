import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  attachSession,
  BASE_URL,
  fillField,
  primeServerEpoch,
  seedDeck,
  seedLocalDevice,
  seedSession,
  serverEpoch,
  statusText,
  syncNow,
  unique,
  waitForDeck,
  waitForHome,
  waitForLocalCopy,
  waitForSynced,
  withDb
} from './helpers';
import { SESSION_COOKIE } from '../../src/lib/server/auth/session.js';
import { SYNC_PROTOCOL } from '../../src/lib/shared/limits.js';
import {
  session as sessionTable,
  settings as settingsTable
} from '../../src/lib/server/db/schema.js';

type OpenedPage = {
  page: Page;
  session: Awaited<ReturnType<typeof seedSession>>;
};

async function openSeededSettings(
  context: BrowserContext,
  path = '/settings'
): Promise<OpenedPage> {
  const session = await seedSession({ name: unique('P07 Device') });
  await attachSession(context, session.token);
  const page = await context.newPage();
  await page.goto('/login');
  await seedLocalDevice(page, session.deviceId);
  await primeServerEpoch(page, await serverEpoch());
  await page.goto('/');
  await waitForLocalCopy(page);
  await page.goto('/notes');
  await page.waitForTimeout(1_500);
  await page.goto(path);
  return { page, session };
}

async function waitForSettingsGeneral(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByLabel('시간대')).toBeVisible({ timeout: 20_000 });
}

async function readLocalSettings(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(async () => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'dims')) return null;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<Record<string, unknown> | null>((resolve, reject) => {
        const tx = db.transaction('settings', 'readonly');
        const request = tx.objectStore('settings').get('singleton');
        request.onsuccess = () => resolve((request.result as Record<string, unknown>) ?? null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function localTableCount(page: Page, table: string): Promise<number> {
  return page.evaluate(async (storeName) => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'dims')) return 0;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const request = tx.objectStore(storeName).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, table);
}

async function localOutboxCount(page: Page): Promise<number> {
  return localTableCount(page, 'outbox');
}

async function saveOfflineNote(
  page: Page,
  deckId: string,
  marker: string,
  expectedOutbox: number
): Promise<void> {
  await expect(page.getByLabel('노트 유형')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('노트 유형').selectOption('basic');
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, 'front', marker);
  await fillField(page, 'back', `${marker}-back`);
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /^(노트 저장|변경 사항 저장|저장)$/ }).click();
  await expect.poll(async () => localOutboxCount(page), { timeout: 10_000 }).toBe(expectedOutbox);
}

test('P07 settings: saves study settings locally, keeps them after reload and syncs to server', async ({
  context
}) => {
  const { page } = await openSeededSettings(context);
  await waitForSettingsGeneral(page);

  await page.getByRole('radio', { name: /자주/ }).check();
  await page.getByLabel('일일 신규 한도').fill('37');
  await page.getByLabel('일일 복습 한도').fill('210');
  await page.getByLabel('시간대').fill('UTC');
  await page.getByRole('button', { name: '저장', exact: true }).click();

  await expect
    .poll(async () => {
      const row = await readLocalSettings(page);
      return row
        ? `${String(row.desired_retention)}|${String(row.new_per_day)}|${String(
            row.reviews_per_day
          )}|${String(row.timezone)}`
        : '';
    })
    .toBe('0.94|37|210|UTC');

  await page.reload();
  await waitForSettingsGeneral(page);
  await expect(page.getByRole('radio', { name: /자주/ })).toBeChecked();
  await expect(page.getByLabel('일일 신규 한도')).toHaveValue('37');
  await expect(page.getByLabel('일일 복습 한도')).toHaveValue('210');
  await expect(page.getByLabel('시간대')).toHaveValue('UTC');

  await syncNow(page);
  await waitForSynced(page);
  await expect
    .poll(
      async () => {
        const row = await withDb((db) => db.select().from(settingsTable).get());
        return row
          ? `${String(row.desiredRetention)}|${String(row.newPerDay)}|${String(
              row.reviewsPerDay
            )}|${row.timezone}`
          : '';
      },
      { timeout: 20_000 }
    )
    .toBe('0.94|37|210|UTC');
});

test('P07 settings: online logout confirms D05, deletes the server session and the local IndexedDB copy', async ({
  context
}) => {
  const { page, session } = await openSeededSettings(context);
  await waitForSettingsGeneral(page);

  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText('먼저 동기화하세요');
  await dialog.getByRole('button', { name: '로그아웃', exact: true }).click();

  await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
  await expect
    .poll(
      async () =>
        withDb((db) =>
          db
            .select()
            .from(sessionTable)
            .all()
            .some((row) => row.id === session.sessionId)
        ),
      { timeout: 10_000 }
    )
    .toBe(false);

  await expect.poll(async () => localTableCount(page, 'settings')).toBe(0);
  await expect.poll(async () => localTableCount(page, 'note')).toBe(0);
  await expect.poll(async () => localTableCount(page, 'outbox')).toBe(0);
  await expect.poll(async () => localTableCount(page, 'sync_state')).toBe(0);
});

test('P07 settings: D05 warns on logout/reset and aborts when another tab writes after opening the dialog', async ({
  context
}) => {
  const deckName = unique('P07 D05 Deck');
  const deckId = await seedDeck({ name: deckName });
  const { page: first } = await openSeededSettings(context, '/');
  await waitForHome(first);
  await waitForDeck(first, deckName);

  // Load both P07 and P05/P04 client chunks before going offline (no SW shell cache in M6).
  await first.getByRole('link', { name: '설정', exact: true }).first().click();
  await waitForSettingsGeneral(first);
  await first.locator('a[href="/notes/new"]').first().click();
  await expect(first).toHaveURL(/\/notes\/new$/);
  await expect(first.getByLabel('노트 유형')).toBeVisible({ timeout: 15_000 });

  const second = await context.newPage();
  await second.goto('/');
  await waitForHome(second);
  await second.goto('/notes/new');
  await expect(second.getByLabel('노트 유형')).toBeVisible({ timeout: 15_000 });

  await context.setOffline(true);
  await expect.poll(async () => statusText(first)).toContain('오프라인');

  await saveOfflineNote(first, deckId, unique('offline-first'), 1);
  await first.getByRole('link', { name: '설정', exact: true }).first().click();
  await expect(first).toHaveURL(/\/settings/);
  await waitForSettingsGeneral(first);

  await first.getByRole('button', { name: '로그아웃', exact: true }).click();
  const logoutDialog = first.getByRole('dialog');
  await expect(logoutDialog).toBeVisible();
  await expect(logoutDialog).toContainText('먼저 동기화하세요');
  await expect(logoutDialog).toContainText('미전송 변경 1건');

  await saveOfflineNote(second, deckId, unique('offline-second'), 2);
  await expect(logoutDialog).toContainText('미전송 변경 2건', { timeout: 10_000 });
  await logoutDialog.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(logoutDialog).toBeVisible();
  await expect(logoutDialog).toContainText('먼저 동기화하세요');
  await expect(first).toHaveURL(/\/settings/);
  await expect.poll(async () => localTableCount(first, 'settings')).toBe(1);
  await logoutDialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(logoutDialog).toBeHidden();

  // Keep app.online true but fail sync so pending changes remain while reset is enabled.
  await context.route('**/api/v1/sync/**', (route) => route.abort());
  await context.setOffline(false);
  await first.getByRole('tab', { name: '기기·동기화' }).click();
  await expect(first).toHaveURL(/\?tab=devices/);
  const reset = first.getByRole('button', { name: '이 기기 초기화', exact: true });
  await expect(reset).toBeEnabled({ timeout: 10_000 });
  await reset.click();

  const resetDialog = first.getByRole('dialog');
  await expect(resetDialog).toBeVisible();
  await expect(resetDialog).toContainText('주의 · 미전송 데이터 있음');
  await expect(resetDialog).toContainText('이 기기를 초기화할까요?');
  await expect(resetDialog).toContainText(
    '미전송 변경 2건 · 미디어 0개 (초기화 시 이 기기에서 삭제됨)'
  );
  await expect(resetDialog.getByRole('button', { name: '먼저 동기화', exact: true })).toBeVisible();
  await expect(resetDialog.getByRole('button', { name: '취소', exact: true })).toBeVisible();

  await saveOfflineNote(second, deckId, unique('offline-third'), 3);
  await expect(resetDialog).toContainText('미전송 변경 3건', { timeout: 10_000 });
  await resetDialog.getByRole('button', { name: '그래도 초기화', exact: true }).click();
  await expect(resetDialog).toBeVisible();
  await expect(resetDialog).toContainText('미전송 변경 3건');
  await expect(first).toHaveURL(/\/settings/);
  await expect.poll(async () => localTableCount(first, 'settings')).toBe(1);
});

test('P07 settings: offline device tab shows the offline notice, disables reset, and refetches devices when online', async ({
  context
}) => {
  const currentName = unique('P07 Offline Device');
  const session = await seedSession({ name: currentName });
  await attachSession(context, session.token);
  const page = await context.newPage();
  await page.goto('/login');
  await seedLocalDevice(page, session.deviceId);
  await primeServerEpoch(page, await serverEpoch());
  await page.goto('/');
  await waitForLocalCopy(page);
  await page.goto('/notes');
  await page.waitForTimeout(1_500);
  await page.goto('/settings?tab=devices');

  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByText(currentName)).toBeVisible({ timeout: 20_000 });

  await context.setOffline(true);
  await expect(page.getByText('인터넷 연결 시 표시')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('이 기기 초기화는 인터넷 연결 시 사용할 수 있습니다.')).toBeVisible();
  await expect(page.getByRole('button', { name: '이 기기 초기화', exact: true })).toBeDisabled();

  const lateName = unique('P07 Late Device');
  await seedSession({ name: lateName });
  await context.setOffline(false);
  await expect(page.getByText(lateName)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('인터넷 연결 시 표시')).toBeHidden();
  await expect(page.getByRole('button', { name: '이 기기 초기화', exact: true })).toBeEnabled();
});

test('P07 settings: revokes another device, refuses current-device revoke button, and rejects self-revoke API with 409', async ({
  context,
  request
}) => {
  const currentName = unique('P07 Current Device');
  const otherName = unique('P07 Other Device');
  const current = await seedSession({ name: currentName });
  const other = await seedSession({ name: otherName });
  await attachSession(context, current.token);
  const page = await context.newPage();
  await page.goto('/login');
  await seedLocalDevice(page, current.deviceId);
  await primeServerEpoch(page, await serverEpoch());
  await page.goto('/');
  await waitForLocalCopy(page);
  await page.goto('/notes');
  await page.waitForTimeout(1_500);
  await page.goto('/settings?tab=devices');

  await expect(page.getByText(otherName)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: `${currentName} 폐기` })).toHaveCount(0);

  const revokeButton = page.getByRole('button', { name: `${otherName} 폐기` });
  await expect(revokeButton).toBeVisible();
  await revokeButton.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('폐기한 기기의 이후 동기화는 거부됩니다.');
  await dialog.getByRole('button', { name: '폐기', exact: true }).click();

  await expect(dialog).toBeHidden({ timeout: 10_000 });
  const otherRow = page.locator('li.device-row').filter({ hasText: otherName });
  await expect(otherRow.getByText('폐기됨')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: `${otherName} 폐기` })).toHaveCount(0);

  const cookie = `${SESSION_COOKIE}=${other.token}`;
  const pushResponse = await request.post(`${BASE_URL}/api/v1/sync/push`, {
    headers: { cookie, origin: BASE_URL, 'content-type': 'application/json' },
    data: { protocol: SYNC_PROTOCOL, device_id: other.deviceId, ack_seq: 0, ops: [] }
  });
  expect(pushResponse.status()).toBe(403);
  const pullResponse = await request.get(
    `${BASE_URL}/api/v1/sync/pull?protocol=${SYNC_PROTOCOL}&since=0`,
    {
      headers: { cookie, origin: BASE_URL }
    }
  );
  expect(pullResponse.status()).toBe(403);

  const selfRevoke = await request.post(`${BASE_URL}/api/v1/devices/${current.deviceId}/revoke`, {
    headers: {
      cookie: `${SESSION_COOKIE}=${current.token}`,
      origin: BASE_URL,
      'content-type': 'application/json'
    }
  });
  expect(selfRevoke.status()).toBe(409);
});

test('P07 settings: settings tabs support ArrowLeft/ArrowRight/Home/End keyboard navigation', async ({
  context
}) => {
  const { page } = await openSeededSettings(context);
  await waitForSettingsGeneral(page);

  const general = page.getByRole('tab', { name: '일반·학습' });
  const types = page.getByRole('tab', { name: '노트 유형' });
  const devices = page.getByRole('tab', { name: '기기·동기화' });
  const tokens = page.getByRole('tab', { name: 'MCP·활동 기록' });
  const data = page.getByRole('tab', { name: '데이터·백업' });

  await general.focus();
  await expect(general).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(types).toBeFocused();
  await expect(types).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=types/);

  await page.keyboard.press('ArrowRight');
  await expect(devices).toBeFocused();
  await expect(devices).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=devices/);

  await page.keyboard.press('Home');
  await expect(general).toBeFocused();
  await expect(general).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=general/);

  await page.keyboard.press('End');
  await expect(data).toBeFocused();
  await expect(data).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=data/);

  await page.keyboard.press('ArrowLeft');
  await expect(tokens).toBeFocused();
  await expect(tokens).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=tokens/);

  await page.keyboard.press('ArrowLeft');
  await expect(devices).toBeFocused();
  await expect(devices).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\?tab=devices/);
});
