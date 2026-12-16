import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { defineConfig } from '@playwright/test';
import { argon2id, hash } from 'argon2';

/**
 * E2E 설정 (docs/A 8절, docs/H 9절, docs/J 12절).
 *
 * - 세로 폰(360×800)·데스크톱(1280×800)에서 전체 시나리오를 실행한다.
 * - 가로 폰(844×390)과 태블릿 폭(768px)은 전용 최소 레이아웃 spec만
 *   `testMatch`/`testIgnore`로 좁혀 실행해 기존 spec의 중복 실행을 막는다.
 * - `npm run build` 뒤 `node build`로 띄운 실제 앱을 대상으로 한다(docs/A M0, docs/G 2절).
 * - 서버는 이 실행 전용 임시 `DATA_DIR`로만 기동한다. 운영 `/data`를 열지 않는다.
 * - 서비스 워커 두 빌드 업데이트 E2E(`sw-update.spec.ts`)는 별도
 *   `npm run test:e2e:sw`로 실행하고 여기서는 제외한다(docs/A 8절, docs/J 12절).
 * - 폰 실기 사설 HTTPS는 여기서 검증하지 않는다.
 */

const port = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${port}`;

// 이 config는 worker에서도 다시 평가될 수 있다. 그때 새 임시 디렉터리를 만들면
// 테스트가 서버와 다른 경로를 검사하므로, 이미 정해진 임시 경로는 그대로 쓴다.
const dataDir = resolve(process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'dims-e2e-')));
if (dataDir === resolve('/data') || !dataDir.startsWith(resolve(tmpdir()) + sep)) {
  throw new Error(`E2E DATA_DIR must be a temp directory, got ${dataDir}`);
}
process.env.E2E_DATA_DIR = dataDir;

// Scenario 1/10/11 exercise the real login form. The hash is generated per run
// so no password hash is committed; the server still verifies via argon2id.
const adminPasswordHash = await hash('dims-test-password', {
  type: argon2id,
  memoryCost: 4096,
  timeCost: 2,
  parallelism: 1
});
process.env.E2E_TEST_PASSWORD = 'dims-test-password';

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // The app server owns one SQLite file; parallel test processes seeding it can
  // collide. Keep E2E serial across projects for deterministic setup.
  workers: 1,
  reporter: process.env.CI
    ? [['list'], ['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure'
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: [/responsive-(landscape|tablet)\.spec\.ts$/, /sw-update\.spec\.ts$/],
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 }
      }
    },
    {
      name: 'phone-chromium',
      testIgnore: [/responsive-(landscape|tablet)\.spec\.ts$/, /sw-update\.spec\.ts$/],
      use: {
        browserName: 'chromium',
        viewport: { width: 360, height: 800 },
        screen: { width: 360, height: 800 },
        hasTouch: true,
        isMobile: true
      }
    },
    {
      name: 'phone-landscape-chromium',
      testMatch: /responsive-landscape\.spec\.ts$/,
      use: {
        browserName: 'chromium',
        viewport: { width: 844, height: 390 },
        screen: { width: 844, height: 390 },
        hasTouch: true,
        isMobile: true
      }
    },
    {
      name: 'tablet-chromium',
      testMatch: /responsive-tablet\.spec\.ts$/,
      use: {
        browserName: 'chromium',
        viewport: { width: 768, height: 1024 },
        screen: { width: 768, height: 1024 },
        hasTouch: true
      }
    }
  ],
  webServer: {
    command: 'node build',
    url: `${baseURL}/healthz`,
    timeout: 120_000,
    // 기존 서버에 붙지 않는다. 이 실행이 띄운 임시 DATA_DIR 서버만 검증한다.
    reuseExistingServer: false,
    env: {
      PORT: String(port),
      HOST: '127.0.0.1',
      ORIGIN: baseURL,
      DATA_DIR: dataDir,
      ADMIN_PASSWORD_HASH: adminPasswordHash
    }
  }
});
