import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  goOffline,
  goOnline,
  ensureDeck,
  openWithSession,
  unique
} from './helpers';

const FIXTURE_DIR = join(process.cwd(), 'tests/fixtures/import');
const SHARED_DECK_NAME = 'P06 임포트 E2E 덱';

function importFixture(
  fixtureName: string,
  token: string,
  replacements: ReadonlyArray<readonly [string, string]>
): { name: string; mimeType: string; buffer: Buffer } {
  let text = readFileSync(join(FIXTURE_DIR, fixtureName), 'utf8');
  for (const [from, to] of replacements) {
    text = text.split(from).join(to);
  }
  const mimeType =
    fixtureName.endsWith('.tsv') || fixtureName.endsWith('.txt') ? 'text/plain' : 'text/csv';
  return { name: fixtureName, mimeType, buffer: Buffer.from(text, 'utf8') };
}

function uniqueToken(prefix: string): string {
  return unique(prefix).replace(/\s+/g, '-');
}

function basicBomPayload(token: string) {
  return importFixture('basic-bom.csv', token, [
    ['りんご', `${token}-りんご`],
    ['Question, one?', `${token}-Question, one?`]
  ]);
}

function duplicatesErrorsPayload(token: string) {
  return importFixture('duplicates-errors.csv', token, [
    ['repeat', `${token}-repeat`],
    ['unique', `${token}-unique`],
    ['only-front', `${token}-only-front`]
  ]);
}

async function chooseFile(
  page: Page,
  payload: { name: string; mimeType: string; buffer: Buffer }
): Promise<void> {
  await expect(page.getByRole('heading', { name: '파일 선택', exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(payload);
  await waitForSettingsStep(page);
}

async function waitForSettingsStep(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.getByLabel('대상 노트 유형')).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByLabel('대상 덱')).toBeEnabled({ timeout: 15_000 });
}

async function expectCurrentStep(page: Page, label: string): Promise<void> {
  await expect(page.locator('ol.steps li[aria-current="step"]')).toContainText(label);
}

async function requestPreview(page: Page): Promise<void> {
  await page.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '미리보기', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.getByRole('heading', { name: /처음 \d+행 렌더링/ })).toBeVisible();
}

async function expectTotals(
  page: Page,
  expected: { add: string; cards: string; skipped: string; errors: string }
): Promise<void> {
  const totals = page.locator('section.totals .total');
  await expect(totals.filter({ hasText: '추가 노트' }).locator('strong')).toHaveText(expected.add);
  await expect(totals.filter({ hasText: '생성 카드' }).locator('strong')).toHaveText(
    expected.cards
  );
  await expect(totals.filter({ hasText: '건너뜀' }).locator('strong')).toHaveText(expected.skipped);
  await expect(totals.filter({ hasText: '오류' }).locator('strong')).toHaveText(expected.errors);
}

async function runImport(page: Page): Promise<void> {
  await page.getByRole('button', { name: '실행', exact: true }).click();
  await expect(page.getByRole('heading', { name: '임포트 결과', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(
    page.getByRole('status').filter({ hasText: '임포트를 완료했습니다.' })
  ).toBeVisible();
}

async function expectResult(
  page: Page,
  expected: { added: string; cards: string; skipped: string; errors: string }
): Promise<void> {
  const row = (label: string) =>
    page.locator('.result-row').filter({ hasText: label }).locator('dd');
  await expect(row('추가한 노트')).toHaveText(expected.added);
  await expect(row('생성한 카드')).toHaveText(expected.cards);
  await expect(row('건너뜀')).toHaveText(expected.skipped);
  await expect(row('오류')).toHaveText(expected.errors);
}

async function selectBasicTarget(page: Page, deckId: string): Promise<void> {
  await expect(page.getByLabel('구분자')).toHaveValue('comma');
  await page.getByLabel('대상 노트 유형').selectOption('basic');
  await page.getByLabel('대상 덱').selectOption(deckId);
}

test('P06 5: CSV/TSV import walks file, settings, preview, run and opens imported notes in P04', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06');
  const payload = basicBomPayload(token);
  const commonTag = `common-${token}`.toLowerCase();
  const page = await openWithSession(context, { path: '/import' });

  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expectCurrentStep(page, '파일');
  await expectNoHorizontalOverflow(page);

  await chooseFile(page, payload);
  await expectCurrentStep(page, '설정');
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText(payload.name)).toBeVisible();
  await expect(page.getByText('2행 · 구분자 쉼표')).toBeVisible();
  await selectBasicTarget(page, deckId);
  await expect(page.getByLabel('대상 버전')).toContainText('v1 (현재)');
  await page.getByLabel('공통 태그').fill(commonTag);
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('field:front');
  await expect(page.getByLabel('열 2 매핑')).toHaveValue('field:back');
  await expect(page.getByLabel('열 3 매핑')).toHaveValue('tags');
  await expect(page.locator('.auto-badge')).toHaveCount(3);

  await requestPreview(page);
  await expectCurrentStep(page, '미리보기');
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole('heading', { name: '처음 2행 렌더링' })).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.preview-row').first()).toContainText(`${token}-りんご`);
  await expect(page.locator('.preview-row').first()).toContainText(commonTag);
  await expect(page.locator('.preview-row').first()).toContainText('fruit, food');
  await expect(page.locator('.preview-row').nth(1)).toContainText(`${token}-Question, one?`);
  await expect(page.locator('.rendered-card .card-host')).toHaveCount(4);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });

  await runImport(page);
  await expectCurrentStep(page, '결과');
  await expectNoHorizontalOverflow(page);
  await expectResult(page, { added: '2', cards: '2', skipped: '0', errors: '0' });

  const pulls: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/sync/pull') {
      pulls.push(request.url());
    }
  });
  await page.getByRole('button', { name: '노트 목록으로', exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
  await expect
    .poll(() => pulls.filter((url) => new URL(url).searchParams.get('counts') === '1').length, {
      timeout: 10_000
    })
    .toBe(1);
  await expect(page.getByRole('link', { name: `${token}-りんご`, exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(
    page.getByRole('link', { name: `${token}-Question, one?`, exact: true })
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('P06 5: importing the same file twice skips all duplicates, then duplicate=add adds them', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06dup');
  const payload = basicBomPayload(token);
  const page = await openWithSession(context, { path: '/import' });

  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await requestPreview(page);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });
  await runImport(page);
  await expectResult(page, { added: '2', cards: '2', skipped: '0', errors: '0' });

  await page.goto('/import');
  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await requestPreview(page);
  await expect(page.locator('.preview-row .status-pill')).toHaveText(['건너뜀', '건너뜀']);
  await expectTotals(page, { add: '0', cards: '0', skipped: '2', errors: '0' });
  await runImport(page);
  await expectResult(page, { added: '0', cards: '0', skipped: '2', errors: '0' });

  await page.goto('/import');
  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await page.getByRole('radio', { name: /새로 추가/ }).check();
  await requestPreview(page);
  await expect(page.locator('.preview-row .status-pill')).toHaveText(['추가', '추가']);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });
  await runImport(page);
  await expectResult(page, { added: '2', cards: '2', skipped: '0', errors: '0' });
});

test('P06: preview lists error rows and the result downloads errors.csv with its row_number header', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06err');
  const payload = duplicatesErrorsPayload(token);
  const page = await openWithSession(context, { path: '/import' });

  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await requestPreview(page);
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole('heading', { name: '오류 행 (1)' })).toBeVisible();
  const errorRow = page.locator('.error-rows li').first();
  await expect(errorRow).toContainText('4행');
  await expect(errorRow).toContainText('앞면: required');
  await expectTotals(page, { add: '3', cards: '3', skipped: '3', errors: '1' });
  await expect(page.getByText('경고 2건')).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(6);
  await expect(page.locator('.preview-row .status-pill')).toHaveText([
    '추가',
    '건너뜀',
    '추가',
    '건너뜀',
    '추가',
    '건너뜀'
  ]);

  await runImport(page);
  await expectResult(page, { added: '3', cards: '3', skipped: '3', errors: '1' });
  const downloadLink = page.getByRole('link', { name: '오류 행 CSV 다운로드 (1건)' });
  await expect(downloadLink).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await downloadLink.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^import-errors-.+\.csv$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  const csv = readFileSync(path!, 'utf8');
  const lines = csv.split(/\r?\n/).filter((line) => line.length > 0);
  expect(lines[0]).toBe('row_number,reason,front,back,tag');
  expect(lines[1]).toBe(`4,front:required,,missing-front,err`);
});

test('P06: changing delimiter and header re-parses columns, samples and mapping without a new upload', async ({
  context
}) => {
  test.setTimeout(120_000);
  const token = uniqueToken('P06shape');
  const page = await openWithSession(context, { path: '/import' });
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/imports') {
      uploads.push(request.url());
    }
  });

  await chooseFile(
    page,
    importFixture('semicolon.csv', token, [
      ['uno', `${token}-uno`],
      ['dos', `${token}-dos`]
    ])
  );
  expect(uploads).toHaveLength(1);
  await expect(page.getByLabel('구분자')).toHaveValue('semicolon');
  await expect(page.locator('.mapping-row')).toHaveCount(3);
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('field:front');
  await expect(page.getByLabel('열 2 매핑')).toHaveValue('field:back');
  await expect(page.getByLabel('열 3 매핑')).toHaveValue('tags');
  await expect(page.locator('.mapping-row').first()).toContainText(`${token}-uno`);

  await page.getByLabel('구분자').selectOption('pipe');
  await expect(page.getByText('열과 샘플을 다시 불러왔습니다')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.mapping-row')).toHaveCount(1);
  await expect(page.locator('.mapping-row').first()).toContainText('front;back;tag');
  await expect(page.locator('.mapping-row').first()).toContainText(`${token}-uno;one;numbers`);
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('ignore');
  await expect(page.getByText('필수 필드를 연결하세요: 앞면')).toBeVisible();
  await expect(page.getByRole('button', { name: '미리보기', exact: true })).toBeDisabled();
  expect(uploads).toHaveLength(1);

  await page.getByLabel('구분자').selectOption('semicolon');
  await expect(page.locator('.mapping-row')).toHaveCount(3, { timeout: 15_000 });
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('field:front');
  await expect(page.getByLabel('열 2 매핑')).toHaveValue('field:back');
  await expect(page.getByLabel('열 3 매핑')).toHaveValue('tags');
  await expect(page.getByLabel('첫 행을 헤더로 사용')).toBeChecked();
  await page.getByLabel('첫 행을 헤더로 사용').uncheck();
  await expect(page.locator('.mapping-row')).toHaveCount(3, { timeout: 15_000 });
  await expect(page.locator('.mapping-row').first()).toContainText('(헤더 없음)');
  await expect(page.locator('.mapping-row').first()).toContainText('front');
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('ignore');
  expect(uploads).toHaveLength(1);
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: '다른 파일 선택', exact: true }).click();
  await chooseFile(
    page,
    importFixture('pipe.txt', token, [
      ['alpha', `${token}-alpha`],
      ['beta', `${token}-beta`]
    ])
  );
  expect(uploads).toHaveLength(2);
  await expect(page.getByLabel('구분자')).toHaveValue('pipe');
  await expect(page.locator('.mapping-row')).toHaveCount(3);
  await page.getByLabel('구분자').selectOption('comma');
  await expect(page.getByText('열과 샘플을 다시 불러왔습니다')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.mapping-row')).toHaveCount(1);
  await expect(page.locator('.mapping-row').first()).toContainText('front|back|memo');
  await expect(page.locator('.mapping-row').first()).toContainText(`${token}-alpha|first|note one`);
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('ignore');
  expect(uploads).toHaveLength(2);

  await page.getByRole('button', { name: '다른 파일 선택', exact: true }).click();
  await chooseFile(
    page,
    importFixture('headerless.tsv', token, [
      ['猫', `${token}-猫`],
      ['犬', `${token}-犬`]
    ])
  );
  expect(uploads).toHaveLength(3);
  await expect(page.getByLabel('구분자')).toHaveValue('tab');
  await expect(page.locator('.mapping-row')).toHaveCount(2);
  await page.getByLabel('첫 행을 헤더로 사용').uncheck();
  await expect(page.locator('.mapping-row').first()).toContainText('(헤더 없음)', {
    timeout: 15_000
  });
  await expect(page.locator('.mapping-row').first()).toContainText(`${token}-猫`);
  await expect(page.locator('.mapping-row').nth(1)).toContainText('cat');
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('ignore');
  await expect(page.getByLabel('열 2 매핑')).toHaveValue('ignore');
  expect(uploads).toHaveLength(3);

  await page.getByLabel('열 1 매핑').selectOption('field:front');
  await page.getByLabel('열 2 매핑').selectOption('field:back');
  await requestPreview(page);
  await expect(page.getByRole('heading', { name: '처음 2행 렌더링' })).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.preview-row').first()).toContainText(`${token}-猫`);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });
  expect(uploads).toHaveLength(3);
});

test('P06 preview renders only the first 20 rows while totals cover every row', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06twenty');
  const lines = ['front,back'];
  for (let index = 1; index <= 25; index += 1) {
    lines.push(`${token}-row-${index},뒷면-${index}`);
  }
  const payload = {
    name: 'twenty-rows.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`\uFEFF${lines.join('\n')}\n`, 'utf8')
  };
  const page = await openWithSession(context, { path: '/import' });

  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await requestPreview(page);
  await expect(page.getByRole('heading', { name: '처음 20행 렌더링' })).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(20, { timeout: 15_000 });
  await expect(page.locator('.preview-row').last()).toContainText(`${token}-row-20`);
  await expect(page.getByText(`${token}-row-21`)).toHaveCount(0);
  await expectTotals(page, { add: '25', cards: '25', skipped: '0', errors: '0' });
  await expectNoHorizontalOverflow(page);
});

test('P06: missing required mapping and duplicate field mapping block preview/run', async ({
  context
}) => {
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06map');
  const page = await openWithSession(context, { path: '/import' });
  await chooseFile(page, basicBomPayload(token));
  await selectBasicTarget(page, deckId);

  await page.getByLabel('열 1 매핑').selectOption('ignore');
  await expect(page.getByText('매핑을 확인하세요')).toBeVisible();
  await expect(page.getByText('필수 필드를 연결하세요: 앞면')).toBeVisible();
  const previewButton = page.getByRole('button', { name: '미리보기', exact: true });
  await expect(previewButton).toBeDisabled();
  await expectCurrentStep(page, '설정');

  await page.getByLabel('열 1 매핑').selectOption('field:front');
  await expect(page.getByText('매핑을 확인하세요')).toBeHidden();
  await page.getByLabel('열 2 매핑').selectOption('field:front');
  await expect(page.getByText('매핑을 확인하세요')).toBeVisible();
  await expect(page.getByText('같은 필드를 두 번 연결할 수 없습니다: 앞면')).toBeVisible();
  await expect(previewButton).toBeDisabled();
  await expectCurrentStep(page, '설정');

  await page.getByLabel('열 2 매핑').selectOption('field:back');
  await expect(previewButton).toBeEnabled();
  await requestPreview(page);
  await expect(page.getByRole('button', { name: '실행', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '설정으로 돌아가기', exact: true }).first().click();
  await waitForSettingsStep(page);
  await page.getByLabel('열 2 매핑').selectOption('field:front');
  await expect(page.getByText('같은 필드를 두 번 연결할 수 없습니다: 앞면')).toBeVisible();
  await expect(previewButton).toBeDisabled();
  await page.getByLabel('열 2 매핑').selectOption('ignore');
  await expect(page.getByText('필수 필드를 연결하세요: 뒷면')).toHaveCount(0);
  await expect(previewButton).toBeEnabled();
});

test('P06 H9 9: offline shows C7 on /import and keeps the current import step after reconnect', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06off');
  const payload = basicBomPayload(token);
  const commonTag = `offline-${token}`.toLowerCase();
  const page = await openWithSession(context, { path: '/import' });

  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await page.getByLabel('공통 태그').fill(commonTag);
  await requestPreview(page);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });

  await goOffline(context, page);
  await expect(
    page.getByRole('heading', { name: '인터넷에 연결되면 사용할 수 있습니다', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeHidden();
  await expectNoHorizontalOverflow(page);

  await goOnline(context, page);
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible();
  await expectCurrentStep(page, '미리보기');
  await expect(page.getByRole('heading', { name: '미리보기', exact: true })).toBeVisible();
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });
  await expect(page.locator('.preview-row').first()).toContainText(token);
  await runImport(page);
  await expectResult(page, { added: '2', cards: '2', skipped: '0', errors: '0' });
});

test('P06 entry paths: settings data tab and P04 more menu open /import', async ({ context }) => {
  const page = await openWithSession(context, { path: '/settings' });
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('tab', { name: '데이터·백업' }).click();
  await expect(page).toHaveURL(/\/settings\?tab=data/);
  const settingsImport = page.getByRole('link', { name: 'CSV/TSV 임포트', exact: true });
  await expect(settingsImport).toBeVisible();
  await settingsImport.click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expectNoHorizontalOverflow(page);

  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.locator('details.more-menu summary[aria-label="더보기"]').click();
  const moreImport = page.locator('details.more-menu a[href="/import"]');
  await expect(moreImport).toBeVisible();
  await moreImport.click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
});

test('P06 entry path: P02 empty state shows the import link', async ({ context }) => {
  await context.route('**/api/v1/sync/pull*', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      rows?: Record<string, unknown[]>;
      counts?: Record<string, number>;
    };
    body.rows = {
      ...(body.rows ?? {}),
      deck: [],
      note: [],
      card: [],
      note_tag: []
    };
    if (body.counts) {
      body.counts = { ...body.counts, deck: 0, note: 0, card: 0, note_tag: 0 };
    }
    await route.fulfill({ response, json: body });
  });

  const page = await openWithSession(context, { path: '/' });
  await expect(page.getByRole('heading', { name: '무엇을 공부할까요?' })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByText('아직 만든 덱이 없습니다')).toBeVisible({ timeout: 20_000 });
  const importLink = page.getByRole('link', { name: 'CSV 임포트', exact: true });
  await expect(importLink).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await importLink.click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('heading', { name: 'CSV/TSV 임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
});
