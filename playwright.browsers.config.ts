import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { defineConfig } from '@playwright/test';
import { argon2id, hash } from 'argon2';

/**
 * Chromium 외 브라우저 CSS 정제·격리 E2E 설정 (docs/A 8절, docs/G 6절).
 *
 * - 기본 `npm run test:e2e` 실행 시간을 늘리지 않도록 별도
 *   `npm run test:e2e:browsers`로 분리한다. `css-containment.spec.ts`만 실행한다.
 * - firefox·webkit 브라우저 바이너리는 미리 설치해야 한다(`npx playwright install firefox webkit`).
 * - `npm run build` 뒤 띄운 실제 앱을 실행 전용 임시 `DATA_DIR`와 별도 주소(기본 4203)에서 검사한다.
 */

const port = Number(process.env.E2E_PORT ?? 4203);
const baseURL = `http://127.0.0.1:${port}`;

// Config는 worker에서도 다시 평가될 수 있다. 이미 정해진 임시 경로는 그대로 쓴다.
const dataDir = resolve(
  process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'dims-browsers-e2e-'))
);
if (dataDir === resolve('/data') || !dataDir.startsWith(resolve(tmpdir()) + sep)) {
  throw new Error(`Browser E2E DATA_DIR must be a temp directory, got ${dataDir}`);
}
process.env.E2E_DATA_DIR = dataDir;

const adminPasswordHash = await hash('dims-test-password', {
  type: argon2id,
  memoryCost: 4096,
  timeCost: 2,
  parallelism: 1
});
process.env.E2E_TEST_PASSWORD = 'dims-test-password';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /css-containment\.spec\.ts$/,
  outputDir: './test-results/css-browsers',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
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
      name: 'css-firefox',
      use: {
        browserName: 'firefox',
        viewport: { width: 1280, height: 800 }
      }
    },
    {
      name: 'css-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 1280, height: 800 }
      }
    }
  ],
  webServer: {
    command: 'node build',
    url: `${baseURL}/healthz`,
    timeout: 120_000,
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
