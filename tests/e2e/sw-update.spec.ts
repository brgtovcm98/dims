import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argon2id, hash } from 'argon2';
import { expect, test, type Page } from '@playwright/test';
import {
  BASE_URL,
  DATA_DIR,
  localOutbox,
  localRows,
  openDeviceContext,
  serverDeckRow,
  serverEpoch,
  syncNowAndWait,
  waitForHome,
  waitForLocalPull
} from './helpers';

/**
 * 실제 두 빌드(버전 A·B)의 서비스 워커 업데이트 전환 (docs/J 11절, docs/G 4절,
 * docs/H C2, docs/A 8절). 기본 `npm run test:e2e`와 분리해 이 파일만 실행한다.
 */

const PROJECT_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

interface RunningServer {
  child: ChildProcess;
  stderr: string;
}

let tempRoot = '';
let buildDirA = '';
let buildDirB = '';
let versionA = '';
let versionB = '';
let passwordHash = '';
let server: RunningServer | null = null;

function buildWithVersion(version: string, destination: string): void {
  try {
    execFileSync('npm', ['run', 'build'], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, DIMS_BUILD_VERSION: version },
      stdio: 'pipe'
    });
  } catch (error) {
    const failure = error as { stderr?: Buffer; message: string };
    throw new Error(
      `build failed for ${version}: ${failure.stderr?.toString() ?? failure.message}`,
      { cause: error }
    );
  }
  const serviceWorker = readFileSync(
    join(PROJECT_ROOT, 'build', 'client', 'service-worker.js'),
    'utf8'
  );
  if (!serviceWorker.includes(version)) {
    throw new Error(`service-worker.js does not contain version ${version}`);
  }
  const metadata = readFileSync(
    join(PROJECT_ROOT, 'build', 'client', '_app', 'version.json'),
    'utf8'
  );
  if (!metadata.includes(version)) {
    throw new Error(`_app/version.json does not contain version ${version}`);
  }
  cpSync(join(PROJECT_ROOT, 'build'), destination, { recursive: true });
}

async function waitForHealth(running: RunningServer, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = '';
  while (Date.now() < deadline) {
    if (running.child.exitCode !== null || running.child.signalCode !== null) {
      throw new Error(
        `server exited early (${running.child.exitCode ?? running.child.signalCode}): ${running.stderr}`
      );
    }
    try {
      const response = await fetch(`${BASE_URL}/healthz`);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error(`server did not become healthy: ${lastError}\n${running.stderr}`);
}

async function startServer(buildDir: string): Promise<void> {
  const child = spawn(process.execPath, [join(buildDir, 'index.js')], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: new URL(BASE_URL).port,
      HOST: '127.0.0.1',
      ORIGIN: BASE_URL,
      DATA_DIR,
      ADMIN_PASSWORD_HASH: passwordHash
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  const running: RunningServer = { child, stderr: '' };
  child.stderr?.on('data', (chunk: Buffer) => {
    running.stderr += chunk.toString();
  });
  server = running;
  await waitForHealth(running);
}

async function stopServer(): Promise<void> {
  const running = server;
  server = null;
  if (!running) return;
  const { child } = running;
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolveStop();
    });
    child.kill('SIGTERM');
  });
}

async function shellCaches(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const names = await caches.keys();
    return names.filter((name) => name.startsWith('dims-shell-')).sort();
  });
}

async function cachedPaths(page: Page, cacheName: string): Promise<string[]> {
  return page.evaluate(async (name) => {
    const cache = await caches.open(name);
    const requests = await cache.keys();
    return requests.map((request) => new URL(request.url).pathname);
  }, cacheName);
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  const runId = Date.now().toString(36);
  versionA = `sw-e2e-a-${runId}`;
  versionB = `sw-e2e-b-${runId}`;
  tempRoot = mkdtempSync(join(tmpdir(), 'dims-sw-builds-'));
  // 복사한 빌드가 프로젝트 node_modules를 찾도록 임시 루트에만 연결한다.
  symlinkSync(join(PROJECT_ROOT, 'node_modules'), join(tempRoot, 'node_modules'), 'dir');
  buildDirA = join(tempRoot, 'build-a');
  buildDirB = join(tempRoot, 'build-b');
  buildWithVersion(versionA, buildDirA);
  buildWithVersion(versionB, buildDirB);
  passwordHash = await hash('dims-test-password', {
    type: argon2id,
    memoryCost: 4096,
    timeCost: 2,
    parallelism: 1
  });
  await startServer(buildDirA);
});

test.afterAll(async () => {
  await stopServer();
  if (tempRoot) {
    const link = join(tempRoot, 'node_modules');
    if (existsSync(link)) unlinkSync(link);
    rmSync(tempRoot, { recursive: true, force: true });
  }
  rmSync(DATA_DIR, { recursive: true, force: true });
});

test('서비스 워커가 실제 두 빌드 사이에서 C2 확인 후에만 전환되고 로컬 사본·아웃박스를 보존한다', async ({
  context
}) => {
  test.setTimeout(240_000);
  const cacheA = `dims-shell-${versionA}`;
  const cacheB = `dims-shell-${versionB}`;

  const opened = await openDeviceContext(context);
  const page = opened.page;
  const session = opened.session;
  const epoch = await serverEpoch();
  await waitForHome(page);

  // 1) A 설치·프리캐시와 첫 제어
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready;
          const names = (await caches.keys()).filter((name) => name.startsWith('dims-shell-'));
          return {
            active: registration.active?.state ?? null,
            caches: names.sort()
          };
        }),
      { timeout: 30_000 }
    )
    .toEqual({ active: 'activated', caches: [cacheA] });

  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload();
    await waitForHome(page);
  }
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      timeout: 20_000
    })
    .toBe(true);

  const cacheAPaths = await cachedPaths(page, cacheA);
  expect(cacheAPaths).toContain('/manifest.webmanifest');
  expect(cacheAPaths).toContain('/__dims_shell__');
  expect(cacheAPaths.some((path) => path.startsWith('/_app/immutable/'))).toBe(true);

  // 2) 오프라인에서 A가 캐시한 (local) 셸로 진입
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
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await page.goto('/');
  await waitForHome(page);

  // 현재 controller(A)를 기억하고 controllerchange를 센다.
  await page.evaluate(() => {
    const state = window as unknown as {
      __dimsSwProbe: { controller: ServiceWorker | null; changes: number };
    };
    state.__dimsSwProbe = { controller: navigator.serviceWorker.controller, changes: 0 };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      state.__dimsSwProbe.changes += 1;
    });
  });

  // 3) 미전송 변경(아웃박스)이 있는 로컬 사본을 만든다. push는 막아 둔다.
  await context.route('**/api/v1/sync/push', (route) => route.abort());
  const deckName = `SW Update Deck ${Date.now()}`;
  await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
  await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
  await expect.poll(async () => (await localOutbox(page)).length, { timeout: 15_000 }).toBe(1);
  const outboxBefore = await localOutbox(page);
  const deckRowsBefore = await localRows<{ id: string; name: string }>(page, 'deck');
  const localDeck = deckRowsBefore.find((row) => row.name === deckName);
  expect(localDeck).toBeDefined();
  expect(outboxBefore[0]).toMatchObject({
    kind: 'upsert',
    entity: 'deck',
    entity_id: localDeck!.id
  });

  // 4) 같은 주소의 서버를 B 빌드로 교체하고 registration.update()로 B를 감지한다.
  await stopServer();
  await startServer(buildDirB);
  const servedWorker = await fetch(`${BASE_URL}/service-worker.js`);
  expect(servedWorker.ok).toBe(true);
  expect(await servedWorker.text()).toContain(versionB);

  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) throw new Error('service worker registration is missing');
    await registration.update();
  });

  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration('/');
          return {
            waiting: Boolean(registration?.waiting),
            waitingState: registration?.waiting?.state ?? null,
            activeState: registration?.active?.state ?? null,
            installing: Boolean(registration?.installing)
          };
        }),
      { timeout: 30_000 }
    )
    .toEqual({
      waiting: true,
      waitingState: 'installed',
      activeState: 'activated',
      installing: false
    });
  await expect.poll(() => shellCaches(page), { timeout: 20_000 }).toEqual([cacheA, cacheB].sort());

  // 5) C2 배너가 뜨지만 사용자 클릭 전에는 자동 skipWaiting이 없다(controller A 유지).
  await expect(
    page.getByText(
      '새 버전이 준비되었습니다. 새로고침하여 업데이트하세요. (미전송 1건 · 먼저 동기화 권장)',
      { exact: true }
    )
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '먼저 동기화', exact: true })).toBeVisible();
  const probeState = await page.evaluate(() => {
    const state = window as unknown as {
      __dimsSwProbe: { controller: ServiceWorker | null; changes: number };
    };
    return {
      sameController: navigator.serviceWorker.controller === state.__dimsSwProbe.controller,
      controllerPresent: Boolean(navigator.serviceWorker.controller),
      changes: state.__dimsSwProbe.changes
    };
  });
  expect(probeState).toEqual({ sameController: true, controllerPresent: true, changes: 0 });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration('/');
        return {
          waiting: Boolean(registration?.waiting),
          activeState: registration?.active?.state ?? null,
          installing: Boolean(registration?.installing)
        };
      })
    )
    .toEqual({ waiting: true, activeState: 'activated', installing: false });

  // 6) [새로고침] → SKIP_WAITING → controllerchange → 새 버전 활성·캐시 교체
  const reloaded = page.waitForEvent('load', { timeout: 20_000 });
  await page.getByRole('button', { name: '새로고침', exact: true }).click();
  await reloaded;
  await waitForHome(page);

  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration('/');
          return {
            waiting: Boolean(registration?.waiting),
            activeState: registration?.active?.state ?? null,
            installing: Boolean(registration?.installing),
            controller: Boolean(navigator.serviceWorker.controller)
          };
        }),
      { timeout: 30_000 }
    )
    .toEqual({
      waiting: false,
      activeState: 'activated',
      installing: false,
      controller: true
    });
  await expect.poll(() => shellCaches(page), { timeout: 20_000 }).toEqual([cacheB]);
  const cacheBPaths = await cachedPaths(page, cacheB);
  expect(cacheBPaths).toContain('/manifest.webmanifest');
  expect(cacheBPaths).toContain('/__dims_shell__');
  expect(cacheBPaths.some((path) => path.startsWith('/_app/immutable/'))).toBe(true);

  // 7) 로컬 사본과 미전송 아웃박스가 보존된다.
  await waitForLocalPull(page, { deviceId: session.deviceId, epoch });
  const outboxAfter = await localOutbox(page);
  expect(outboxAfter).toHaveLength(1);
  expect(outboxAfter[0]).toMatchObject({
    kind: 'upsert',
    entity: 'deck',
    entity_id: localDeck!.id
  });
  const deckRowsAfter = await localRows<{ id: string; name: string }>(page, 'deck');
  expect(deckRowsAfter.find((row) => row.id === localDeck!.id)?.name).toBe(deckName);

  // 보존된 변경을 새 버전에서 그대로 동기화할 수 있다.
  await context.unroute('**/api/v1/sync/push');
  await syncNowAndWait(page);
  await expect.poll(async () => (await localOutbox(page)).length, { timeout: 20_000 }).toBe(0);
  expect((await serverDeckRow(localDeck!.id))?.name).toBe(deckName);
});
