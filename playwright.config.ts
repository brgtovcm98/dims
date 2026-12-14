import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * E2E 설정 (docs/A 8절, docs/H 9절, docs/J 12절).
 *
 * - 폰·데스크톱 두 뷰포트에서 Chromium으로 실행한다(H 9절: 360px·1280px).
 * - `npm run build` 뒤 `node build`로 띄운 실제 앱을 대상으로 한다(docs/A M0, docs/G 2절).
 * - 서버는 이 실행 전용 임시 `DATA_DIR`로만 기동한다. 운영 `/data`를 열지 않는다.
 * - 서비스 워커 오프라인 새로고침(M6)과 폰 실기 사설 HTTPS는 여기서 검증하지 않는다.
 */

const port = Number(process.env.E2E_PORT ?? 4173);
const baseURL = `http://127.0.0.1:${port}`;
const webServerCommand = process.env.E2E_WEB_SERVER_COMMAND ?? 'node build';

// 이 config는 worker에서도 다시 평가될 수 있다. 그때 새 임시 디렉터리를 만들면
// 테스트가 서버와 다른 경로를 검사하므로, 이미 정해진 임시 경로는 그대로 쓴다.
const dataDir = resolve(
  process.env.E2E_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'dims-e2e-')),
);
if (dataDir === resolve('/data') || !dataDir.startsWith(resolve(tmpdir()) + sep)) {
  throw new Error(`E2E DATA_DIR must be a temp directory, got ${dataDir}`);
}
process.env.E2E_DATA_DIR = dataDir;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [
        ['list'],
        ['github'],
        ['html', { open: 'never', outputFolder: 'playwright-report' }],
      ]
    : [
        ['list'],
        ['html', { open: 'never', outputFolder: 'playwright-report' }],
      ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'phone-chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 360, height: 800 },
        screen: { width: 360, height: 800 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: {
    command: webServerCommand,
    url: `${baseURL}/healthz`,
    timeout: 120_000,
    // 기존 서버에 붙지 않는다. 이 실행이 띄운 임시 DATA_DIR 서버만 검증한다.
    reuseExistingServer: false,
    env: {
      PORT: String(port),
      HOST: '127.0.0.1',
      ORIGIN: baseURL,
      DATA_DIR: dataDir,
    },
  },
});
