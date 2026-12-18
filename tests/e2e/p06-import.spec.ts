import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  expectNoHorizontalOverflow,
  goOffline,
  goOnline,
  ensureDeck,
  openWithSession,
  revealNoteRow,
  seedCustomType,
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
  await expect(page.getByRole('heading', { name: '가져오기 설정', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.getByLabel('노트 유형')).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByLabel('덱')).toBeEnabled({ timeout: 15_000 });
}

async function expectCurrentStep(page: Page, label: string): Promise<void> {
  await expect(page.locator('ol.steps li[aria-current="step"]')).toContainText(label);
}

async function requestPreview(page: Page): Promise<void> {
  await page.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '노트 미리보기', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await expect(page.locator('.preview-table')).toBeVisible();
}

async function expectTotals(
  page: Page,
  expected: { add: string; cards: string; skipped: string; errors: string }
): Promise<void> {
  const band = page.locator('section.totals[aria-label="예상 결과"]');
  const cell = (label: string) => band.locator('.total').filter({ hasText: label });
  await expect(cell('전체 행').locator('strong')).toHaveText(/^\d+행$/);
  await expect(cell('추가 예정').locator('strong')).toHaveText(`${expected.add}개`);
  await expect(cell('추가 예정').locator('.total-sub')).toHaveText(`카드 ${expected.cards}장`);
  await expect(cell('중복 건너뜀').locator('strong')).toHaveText(`${expected.skipped}행`);
  await expect(cell('오류').locator('strong')).toHaveText(`${expected.errors}행`);
}

async function runImport(page: Page): Promise<void> {
  await page.getByRole('button', { name: '임포트 실행', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^노트 \d+개를 추가했습니다$/ })).toBeVisible({
    timeout: 15_000
  });
}

async function expectResult(
  page: Page,
  expected: { added: string; cards: string; skipped: string; errors: string }
): Promise<void> {
  const band = page.locator('section.totals[aria-label="임포트 요약"]');
  const cell = (label: string) => band.locator('.total').filter({ hasText: label });
  const total = Number(expected.added) + Number(expected.skipped) + Number(expected.errors);
  await expect(cell('전체 행').locator('strong')).toHaveText(`${total}행`);
  await expect(cell('추가 완료').locator('strong')).toHaveText(`${expected.added}개`);
  await expect(cell('추가 완료').locator('.total-sub')).toHaveText(`카드 ${expected.cards}장`);
  await expect(cell('중복 건너뜀').locator('strong')).toHaveText(`${expected.skipped}행`);
  await expect(cell('오류').locator('strong')).toHaveText(`${expected.errors}행`);
}

async function selectBasicTarget(page: Page, deckId: string): Promise<void> {
  await expect(page.getByLabel('구분자')).toHaveValue('comma');
  await page.getByLabel('노트 유형').selectOption('basic');
  await page.getByLabel('덱').selectOption(deckId);
}

test('P06 5: CSV/TSV import walks file, settings, preview, run and opens imported notes in P04', async ({
  context
}, testInfo) => {
  test.setTimeout(90_000);
  const deckId = await ensureDeck(SHARED_DECK_NAME);
  const token = uniqueToken('P06');
  const payload = basicBomPayload(token);
  const commonTag = `common-${token}`.toLowerCase();
  const page = await openWithSession(context, { path: '/import' });

  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expectCurrentStep(page, '파일');
  await expectNoHorizontalOverflow(page);

  await chooseFile(page, payload);
  await expectCurrentStep(page, '설정');
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText(payload.name)).toBeVisible();
  await expect(page.locator('.file-chip')).toContainText('2행 · UTF-8');
  await selectBasicTarget(page, deckId);
  await expect(page.getByText('현재 버전 v1')).toBeVisible();
  await page.getByLabel('공통 태그').fill(commonTag);
  await expect(page.getByLabel('열 1 매핑')).toHaveValue('field:front');
  await expect(page.getByLabel('열 2 매핑')).toHaveValue('field:back');
  await expect(page.getByLabel('열 3 매핑')).toHaveValue('tags');
  await expect(page.locator('.auto-badge')).toHaveCount(3);
  if (!testInfo.project.name.includes('phone')) {
    const mappingMetrics = await page
      .locator('.mapping-row')
      .first()
      .evaluate((element) => {
        const row = element.getBoundingClientRect();
        const select = element.querySelector('.select-field')!.getBoundingClientRect();
        const badge = element.querySelector('.auto-badge')!.getBoundingClientRect();
        return {
          rowHeight: row.height,
          selectWidth: select.width,
          sameLine: Math.abs(select.top + select.height / 2 - (badge.top + badge.height / 2)) < 2
        };
      });
    expect(mappingMetrics.rowHeight).toBe(44);
    expect(mappingMetrics.selectWidth).toBeLessThanOrEqual(256);
    expect(mappingMetrics.sameLine).toBe(true);
  }

  await requestPreview(page);
  await expectCurrentStep(page, '미리보기');
  await expectNoHorizontalOverflow(page);
  await expect(page.getByText('중복 및 오류 행을 제외하고 노트 2개를 추가합니다.')).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.preview-row').first()).toContainText(`${token}-りんご`);
  await expect(page.locator('.preview-row').first()).toContainText(commonTag);
  await expect(page.locator('.preview-row').first()).toContainText('fruit, food');
  await expect(page.locator('.preview-row').nth(1)).toContainText(`${token}-Question, one?`);
  await expect(page.locator('.preview-table .card-host')).toHaveCount(0);
  await expectTotals(page, { add: '2', cards: '2', skipped: '0', errors: '0' });

  await runImport(page);
  await expectCurrentStep(page, '결과');
  await expectNoHorizontalOverflow(page);
  await expectResult(page, { added: '2', cards: '2', skipped: '0', errors: '0' });
  await expect(page.locator('.error-result-card')).toHaveCount(0);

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
  const firstRow = await revealNoteRow(page, `${token}-りんご`);
  await expect(firstRow.getByRole('link', { name: `${token}-りんご`, exact: true })).toBeVisible();
  const secondRow = await revealNoteRow(page, `${token}-Question, one?`);
  await expect(
    secondRow.getByRole('link', { name: `${token}-Question, one?`, exact: true })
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
  await expect(page.locator('.preview-row .status-pill')).toHaveText([
    '중복 · 건너뜀',
    '중복 · 건너뜀'
  ]);
  await expectTotals(page, { add: '0', cards: '0', skipped: '2', errors: '0' });
  await runImport(page);
  await expectResult(page, { added: '0', cards: '0', skipped: '2', errors: '0' });

  await page.goto('/import');
  await chooseFile(page, payload);
  await selectBasicTarget(page, deckId);
  await page.getByLabel('중복 처리').selectOption('add');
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
  await expect(page.locator('tr.preview-row.error-row')).toHaveCount(1);
  const errorRow = page.locator('tr.preview-row.error-row').first();
  await expect(errorRow).toContainText('4');
  await expect(errorRow).toContainText('오류 · 앞면 누락');
  await expect(errorRow).toContainText('비어 있음');
  await expectTotals(page, { add: '3', cards: '3', skipped: '3', errors: '1' });
  await expect(page.getByText('경고 2건')).toBeVisible();
  await expect(page.locator('.preview-row')).toHaveCount(7);
  await expect(page.locator('.preview-row .status-pill')).toHaveText([
    '추가',
    '중복 · 건너뜀',
    '오류 · 앞면 누락',
    '추가',
    '중복 · 건너뜀',
    '추가',
    '중복 · 건너뜀'
  ]);

  await runImport(page);
  await expectResult(page, { added: '3', cards: '3', skipped: '3', errors: '1' });
  const errorCard = page.locator('.error-result-card');
  await expect(errorCard).toBeVisible();
  await expect(errorCard.getByRole('heading', { name: '오류 1행' })).toBeVisible();
  await expect(errorCard).toContainText('파일 4행');
  await expect(errorCard).toContainText('앞면에 값이 없습니다.');
  const downloadLink = page.getByRole('link', { name: '오류 행 CSV 다운로드', exact: true });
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
  await expect(page.locator('.preview-table')).toBeVisible();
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
  await expect(page.getByRole('button', { name: '임포트 실행', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '이전', exact: true }).click();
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
  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeHidden();
  await expectNoHorizontalOverflow(page);

  await goOnline(context, page);
  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeVisible();
  await expectCurrentStep(page, '미리보기');
  await expect(page.getByRole('heading', { name: '노트 미리보기', exact: true })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeVisible({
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
  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
});

test('P06: custom-type mapping and preview use compact desktop rows and 6 columns with details toggle', async ({
  context
}, testInfo) => {
  test.setTimeout(90_000);
  const fieldNames = [
    '단어',
    '읽는 법',
    '뜻',
    '예문',
    '예문 해석',
    '품사',
    '이미지',
    '발음',
    '메모'
  ];
  const definition: NoteTypeDefinition = {
    fields: fieldNames.map((name, index) => ({
      id: `f${index + 1}`,
      name,
      kind: 'markdown',
      required: index < 3
    })),
    sort_field_id: 'f1',
    templates: [
      {
        id: 't1',
        name: '단어 → 뜻',
        mode: 'blocks',
        front: [{ field_id: 'f1', style: 'title' }],
        back: [{ field_id: 'f3', style: 'body' }]
      },
      {
        id: 't2',
        name: '뜻 → 단어',
        mode: 'blocks',
        front: [{ field_id: 'f3', style: 'title' }],
        back: [{ field_id: 'f1', style: 'body' }]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({ name: unique('P06 일본어 단어'), definition });
  const page = await openWithSession(context, { path: '/import' });
  const rows = [
    [
      '見直す',
      'みなおす',
      '다시 검토하다',
      'もう一度、計画を見直す。',
      '계획을 다시 한 번 검토한다.',
      '동사'
    ],
    ['確かめる', 'たしかめる', '확인하다', '事実を確かめる。', '사실을 확인하다', '동사'],
    ['進める', '', '진행하다', '前へ進める。', '앞으로 나아가다', '동사']
  ].map((row) => [...row, '', '', ''].slice(0, 9));
  const csv = [fieldNames.join(','), ...rows.map((row) => row.join(','))].join('\n');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'jlpt.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8')
  });
  await expect(page.getByRole('heading', { name: '가져오기 설정', exact: true })).toBeVisible({
    timeout: 15_000
  });
  await page.locator('#import-type-select').selectOption(custom.typeId);
  await page.getByLabel('공통 태그').fill('동사');
  await expect(page.locator('.mapping-row')).toHaveCount(9, { timeout: 15_000 });
  const isPhone = testInfo.project.name.includes('phone');
  if (!isPhone) {
    const mapping = await page.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('.mapping-row')];
      const first = rows[0]!;
      const select = first.querySelector<HTMLElement>('.select-field')!.getBoundingClientRect();
      const badge = first.querySelector<HTMLElement>('.auto-badge')!.getBoundingClientRect();
      const fileName = first.querySelector<HTMLElement>('.mapping-column strong')!;
      return {
        rowHeights: rows.map((row) => row.getBoundingClientRect().height),
        selectWidth: select.width,
        sameLine: Math.abs(select.top + select.height / 2 - (badge.top + badge.height / 2)) < 2,
        fileNameWhiteSpace: getComputedStyle(fileName).whiteSpace
      };
    });
    expect(mapping.rowHeights).toEqual(Array(9).fill(44));
    expect(mapping.selectWidth).toBeLessThanOrEqual(256);
    expect(mapping.sameLine).toBe(true);
    expect(mapping.fileNameWhiteSpace).toBe('nowrap');
  }

  await page.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '노트 미리보기', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('tr.preview-row')).toHaveCount(3, { timeout: 15_000 });
  const table = page.locator('.preview-table.custom-preview-table');
  await expect(table).toBeVisible();
  await expect(table.locator('thead th')).toHaveText([
    '파일 행',
    '단어',
    '읽는 법',
    '뜻',
    '생성 카드',
    '상태'
  ]);
  if (!isPhone) {
    const tableMetrics = await table.evaluate((element) => {
      const headers = [...element.querySelectorAll('thead th')];
      const rows = [...element.querySelectorAll('tr.preview-row')];
      return {
        headerHeight: headers[0]!.getBoundingClientRect().height,
        rowHeights: rows.map((row) => row.getBoundingClientRect().height),
        wrapWidth: element.closest('.preview-table-wrap')!.getBoundingClientRect().width
      };
    });
    expect(tableMetrics.headerHeight).toBe(44);
    expect(tableMetrics.rowHeights).toEqual([68, 68, 68]);
    expect(tableMetrics.wrapWidth).toBe(936);
  }
  await expect(page.locator('.preview-detail-row')).toHaveCount(0);
  const toggle = page.locator('.custom-preview-table .more-toggle').first();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const detail = page.locator('.preview-detail-row');
  await expect(detail).toHaveCount(1);
  await expect(detail).toContainText('계획을 다시 한 번 검토한다.');
  await expect(detail).toContainText('태그');
  await expect(detail).toContainText('동사');
  await expect(table).toBeVisible();
  await expectNoHorizontalOverflow(page);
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
  await expect(page.getByRole('heading', { name: '오늘의 학습' })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByText('아직 만든 덱이 없습니다')).toBeVisible({ timeout: 20_000 });
  const importLink = page.getByRole('link', { name: 'CSV 임포트', exact: true });
  await expect(importLink).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await importLink.click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('heading', { name: '임포트', exact: true })).toBeVisible({
    timeout: 20_000
  });
});
