import { expect, test, type APIResponse, type BrowserContext, type Page } from '@playwright/test';
import { BASE_SECURITY_HEADERS } from '../../src/lib/server/http/security-headers.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  BASE_URL,
  fillField,
  openWithSession,
  seedCustomType,
  seedDeck,
  seedMcpDraftNote,
  seedNote,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=',
  'base64'
);

interface CspViolation {
  directive: string;
  blockedURI: string;
  sourceFile: string;
  lineNumber: number;
  sample: string;
}

async function monitorContext(context: BrowserContext): Promise<string[]> {
  const errors: string[] = [];
  await context.addInitScript(() => {
    const state = window as unknown as { __cspViolations?: unknown[] };
    state.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      state.__cspViolations!.push({
        directive: event.effectiveDirective || event.violatedDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        sample: event.sample
      });
    });
  });
  context.on('page', (page) => {
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  });
  return errors;
}

async function expectNoCspViolations(
  page: Page,
  errors: readonly string[],
  screen: string
): Promise<void> {
  const violations = await page.evaluate(
    () => (window as unknown as { __cspViolations?: CspViolation[] }).__cspViolations ?? []
  );
  expect(violations, `${screen}: CSP violations`).toEqual([]);
  expect(errors, `${screen}: console errors`).toEqual([]);
}

function parseDirectives(csp: string): Map<string, string> {
  return new Map(
    csp.split(';').map((part) => {
      const trimmed = part.trim();
      const separator = trimmed.indexOf(' ');
      return separator === -1
        ? [trimmed, '']
        : [trimmed.slice(0, separator), trimmed.slice(separator + 1)];
    })
  );
}

function expectSecurityHeaders(response: APIResponse, exactBaseCsp: boolean): void {
  const headers = response.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('same-origin');
  const csp = headers['content-security-policy'];
  expect(csp).toBeTruthy();
  const directives = parseDirectives(csp!);
  expect(directives.get('default-src')).toBe("'self'");
  expect(directives.get('base-uri')).toBe("'self'");
  expect(directives.get('form-action')).toBe("'self'");
  expect(directives.get('frame-ancestors')).toBe("'none'");
  expect(directives.get('frame-src')).toBe("'none'");
  expect(directives.get('object-src')).toBe("'none'");
  expect(directives.get('img-src')).toBe("'self' data: blob:");
  expect(directives.get('media-src')).toBe("'self' blob:");
  expect(directives.get('font-src')).toBe("'self'");
  expect(directives.get('connect-src')).toBe("'self'");
  expect(directives.get('worker-src')).toBe("'self'");
  expect(directives.get('manifest-src')).toBe("'self'");
  expect(directives.get('style-src')).toBe("'self' 'unsafe-inline'");
  const scriptSrc = directives.get('script-src') ?? '';
  expect(scriptSrc).toContain("'self'");
  expect(scriptSrc).toContain("'sha256-");
  expect(scriptSrc).not.toContain('unsafe-inline');
  expect(scriptSrc).not.toContain('unsafe-eval');
  if (exactBaseCsp) {
    expect(csp).toBe(BASE_SECURITY_HEADERS['Content-Security-Policy']);
  }
}

test('security headers cover HTML, API, MCP, healthz, static assets and service worker path', async ({
  context
}) => {
  await seedDeck({ name: unique('Headers Deck') });
  const page = await openWithSession(context);
  await waitForHome(page);
  const api = page.request;

  const home = await api.get('/');
  expect(home.status()).toBe(200);
  expectSecurityHeaders(home, false);
  const html = await home.text();
  const assetPath = /\/_app\/immutable\/[^"' )]+\.(?:js|css)/.exec(html)?.[0];
  expect(assetPath).toBeTruthy();
  const asset = await api.get(assetPath!);
  expect(asset.status()).toBe(200);
  expectSecurityHeaders(asset, true);

  const health = await api.get('/healthz');
  expect(health.status()).toBe(200);
  expectSecurityHeaders(health, true);

  const pull = await api.get('/api/v1/sync/pull?protocol=3&since=0');
  expect(pull.status()).toBe(200);
  expectSecurityHeaders(pull, true);

  const mcp = await api.post('/mcp', {
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    data: '{}'
  });
  expect(mcp.status()).toBe(401);
  expectSecurityHeaders(mcp, true);

  // The service worker itself is M6 work; any response on that path already
  // carries the shared headers (static asset or SvelteKit 404 page).
  const worker = await api.get('/service-worker.js');
  expect([200, 404]).toContain(worker.status());
  expectSecurityHeaders(worker, worker.status() === 200);
});

test('CSP has no violations across login, home, study, note edit, HTML/CSS preview, media attach and AI review', async ({
  browser,
  context
}, testInfo) => {
  test.setTimeout(120_000);

  const deckName = unique('CSP Deck');
  const deckId = await seedDeck({ name: deckName });
  const basicFront = unique('CSP basic front');
  const basicNote = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: basicFront, back: 'CSP basic back' }
  });

  const imageDefinition: NoteTypeDefinition = {
    fields: [
      { id: 'front', name: '앞면', kind: 'markdown', required: true },
      { id: 'image', name: '이미지', kind: 'image', required: false }
    ],
    sort_field_id: 'front',
    templates: [
      {
        id: 't1',
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: 'front', style: 'body' }],
        back: [{ field_id: 'image', style: 'body' }]
      }
    ],
    css: ''
  };
  const imageType = await seedCustomType({
    name: unique('CSP image type'),
    definition: imageDefinition
  });

  const htmlTypeName = unique('CSP html type');
  const htmlDefinition: NoteTypeDefinition = {
    fields: [
      { id: 'word', name: '단어', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true }
    ],
    sort_field_id: 'word',
    templates: [
      {
        id: 't-html',
        name: 'HTML 템플릿',
        mode: 'html',
        front_html: '<div class="csp-front">{{f:word}}</div>',
        back_html: '<div class="csp-back">{{f:meaning}}</div>'
      }
    ],
    css: '.csp-front { color: var(--dims-review); }'
  };
  const htmlType = await seedCustomType({ name: htmlTypeName, definition: htmlDefinition });
  await seedNote({
    deckId,
    notetype: htmlType.typeId,
    versionId: htmlType.versionId,
    definition: htmlDefinition,
    fields: { word: 'CSP HTML 단어', meaning: 'CSP HTML 뜻' }
  });

  const draftTitle = unique('CSP draft');
  await seedMcpDraftNote({ deckId, front: draftTitle, back: 'CSP draft back' });

  // Login screen without a session (theme inline script must be allowed by hash).
  const loginContext = await browser.newContext({
    baseURL: BASE_URL,
    viewport: testInfo.project.use.viewport,
    screen: testInfo.project.use.screen,
    hasTouch: testInfo.project.use.hasTouch,
    isMobile: testInfo.project.use.isMobile
  });
  const loginErrors = await monitorContext(loginContext);
  const loginPage = await loginContext.newPage();
  await loginPage.goto('/login');
  await expect(loginPage.getByRole('button', { name: '로그인', exact: true })).toBeVisible({
    timeout: 20_000
  });
  expect(await loginPage.evaluate(() => document.documentElement.dataset.theme)).toMatch(
    /^(light|dark)$/
  );
  await expectNoCspViolations(loginPage, loginErrors, 'login');
  await loginContext.close();

  const errors = await monitorContext(context);
  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);
  await expectNoCspViolations(page, errors, 'home');

  await page.goto(`/study/${deckId}`);
  await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('button', { name: '정답 보기', exact: true }).click();
  await expect(page.locator('.card-host').first()).toBeVisible();
  await expectNoCspViolations(page, errors, 'study');

  await page.goto(`/notes/${basicNote.noteId}`);
  await expect(page.locator('#field-front')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#field-front')).toHaveValue(basicFront);
  const editPreviewToggle = page
    .getByRole('tab', { name: '미리보기', exact: true })
    .or(page.getByRole('button', { name: '미리보기', exact: true }));
  if (await editPreviewToggle.first().isVisible()) await editPreviewToggle.first().click();
  await expect(page.locator('.card-host').first()).toContainText(basicFront);
  await expectNoCspViolations(page, errors, 'note edit');

  await page.goto(`/note-types/${htmlType.typeId}`);
  await expect(page.getByRole('heading', { name: htmlTypeName })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('button', { name: '카드 템플릿', exact: true }).click();
  await expect(page.getByRole('region', { name: '카드 템플릿' })).toBeVisible();
  const previewToggle = page
    .getByRole('group', { name: '편집/미리보기 전환' })
    .getByRole('button', { name: '미리보기', exact: true });
  if (await previewToggle.isVisible()) await previewToggle.click();
  const htmlPreviewHost = page.locator('section[aria-label="미리보기"] .card-host').first();
  await expect(htmlPreviewHost).toBeVisible({ timeout: 10_000 });
  await expect
    .poll(async () =>
      htmlPreviewHost.evaluate((element) =>
        Boolean(element.shadowRoot?.querySelector('.csp-front'))
      )
    )
    .toBe(true);
  await expectNoCspViolations(page, errors, 'HTML/CSS preview');

  await page.goto('/notes/new');
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByLabel('노트 유형').selectOption(imageType.typeId);
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, 'front', unique('CSP media'));
  await page.locator('input[type="file"]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG
  });
  await expect(page.locator('#field-image')).toHaveValue(/\/media\/[0-9a-f]{64}/);
  const mediaPreviewToggle = page
    .getByRole('tab', { name: '미리보기', exact: true })
    .or(page.getByRole('button', { name: '미리보기', exact: true }));
  if (await mediaPreviewToggle.first().isVisible()) await mediaPreviewToggle.first().click();
  const mediaImage = page.locator('.card-host img').first();
  await expect
    .poll(async () => mediaImage.getAttribute('src'), { timeout: 10_000 })
    .toMatch(/^blob:/);
  await expect
    .poll(
      async () => mediaImage.evaluate((element) => (element as HTMLImageElement).naturalWidth > 0),
      { timeout: 10_000 }
    )
    .toBe(true);
  await expectNoCspViolations(page, errors, 'media attach');

  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('button', { name: /^AI 검토/ }).click();
  // 데스크톱 AI 검토는 목록 카드와 미리보기 패널에 같은 제목이 함께 보인다.
  await expect(page.getByText(draftTitle, { exact: true }).first()).toBeVisible({
    timeout: 20_000
  });
  await expectNoCspViolations(page, errors, 'AI review');
});
