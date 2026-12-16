import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * 서비스 워커 두 빌드 업데이트 E2E 설정 (docs/A 8절, docs/J 11·12절).
 *
 * - 기본 `npm run test:e2e`와 분리한다. 이 설정은 `sw-update.spec.ts`만 실행한다.
 * - spec이 빌드 두 개(버전 A·B)를 만들어 임시 디렉터리에 복사하고, 이 실행 전용
 *   임시 `DATA_DIR`와 별도 주소(기본 4202)에서 서버를 A→B로 교체한다.
 * - 기본 config의 webServer를 쓰지 않으므로 spec이 서버 프로세스를 직접 관리한다.
 */

const port = Number(process.env.E2E_PORT ?? 4202);
const baseURL = `http://127.0.0.1:${port}`;

// Config는 worker에서도 다시 평가될 수 있다. 이미 정해진 임시 경로는 그대로 쓴다.
const dataDir = resolve(process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'dims-sw-e2e-')));
if (dataDir === resolve('/data') || !dataDir.startsWith(resolve(tmpdir()) + sep)) {
  throw new Error(`SW E2E DATA_DIR must be a temp directory, got ${dataDir}`);
}
process.env.E2E_DATA_DIR = dataDir;
process.env.E2E_PORT = String(port);

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /sw-update\.spec\.ts$/,
  outputDir: './test-results/sw-update',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 240_000,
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
      name: 'sw-update-chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 }
      }
    }
  ]
});
