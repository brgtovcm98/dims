import { expect, test } from '@playwright/test';
import type { NoteTypeRow, NoteTypeVersionRow } from '../../src/lib/client/db/tables.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  expectNoHorizontalOverflow,
  localRows,
  openWithSession,
  seedCustomType,
  unique,
  waitForHome
} from './helpers';

const BASE_TEMPLATE: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
    { id: 'example', name: '예문', kind: 'markdown', required: false }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't-forward',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'title' }],
      back: [{ field_id: 'meaning', style: 'body' }]
    }
  ],
  css: ''
};

async function openTemplateTab(
  page: import('@playwright/test').Page,
  typeId: string,
  typeName: string
): Promise<void> {
  await page.goto(`/note-types/${typeId}`);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  await page.getByRole('button', { name: '카드 템플릿', exact: true }).click();
  await expect(page.getByRole('region', { name: '카드 템플릿' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '템플릿 선택' })).toBeVisible();
}

test('C11b templates: block template add/move/style edit saves a new version', async ({
  context
}, testInfo) => {
  test.setTimeout(90_000);
  const isPhone = testInfo.project.name.includes('phone');
  const typeName = unique('C11b Block Type');
  const longFieldName = '응용문제풀이와추가설명을포함하는긴이름의필드';
  const custom = await seedCustomType({
    name: typeName,
    definition: {
      ...BASE_TEMPLATE,
      fields: [
        ...BASE_TEMPLATE.fields,
        { id: 'explanation', name: longFieldName, kind: 'markdown', required: false }
      ]
    }
  });
  const page = await openWithSession(context, { name: 'C11b block device' });
  await waitForHome(page);
  await openTemplateTab(page, custom.typeId, typeName);

  const palette = page.getByRole('complementary', { name: '필드' });
  const fieldName = palette.getByText(longFieldName, { exact: true });
  const front = page.getByRole('region', { name: '앞면 블록' });
  await expect(fieldName).toBeVisible();
  expect(
    await fieldName.evaluate(
      (name) => name.scrollWidth <= name.clientWidth && name.scrollHeight <= name.clientHeight
    )
  ).toBe(true);
  await expect(front).toBeVisible();
  await expect(page.getByRole('region', { name: '뒷면 블록' })).toBeVisible();
  if (!isPhone) {
    const paletteBox = await palette.boundingBox();
    const frontBox = await front.boundingBox();
    expect(paletteBox).not.toBeNull();
    expect(frontBox).not.toBeNull();
    if (!paletteBox || !frontBox) throw new Error('palette/front panel bounding box missing');
    expect(paletteBox.width).toBeGreaterThan(frontBox.width);
    expect(Math.abs(paletteBox.y - frontBox.y)).toBeLessThanOrEqual(1);
  }

  if (isPhone) {
    await expect(page.locator('.editor-page .mobile-template-label')).toBeVisible();
    await expect(page.locator('.editor-page .save-label-short')).toBeVisible();
    await expect(page.locator('.editor-page .save-label-full')).toBeHidden();
    const backAfter = await page
      .locator('.editor-page .back')
      .evaluate((element) => getComputedStyle(element, '::after').content);
    expect(backAfter).toContain('취소');
  }

  const exampleRow = page.locator('li.field-row').filter({
    has: page.locator('[role="group"][aria-label="예문 필드"]')
  });
  await exampleRow.getByRole('button', { name: '앞면에 추가', exact: true }).click();
  await expect(page.locator('.face-column[data-face="front"] .block-row')).toHaveCount(2);

  await page.getByRole('button', { name: '예문 앞면 블록 메뉴', exact: true }).click();
  const moveMenu = page.locator('.block-menu .menu-pop');
  await moveMenu.getByRole('menuitem', { name: /위로 이동/ }).click();
  await expect(page.locator('.face-column[data-face="front"] .block-row').first()).toContainText(
    '예문'
  );

  await page.getByRole('button', { name: '예문 앞면 블록 메뉴', exact: true }).click();
  const styleMenu = page.locator('.block-menu .menu-pop');
  await styleMenu.getByRole('menuitem', { name: /글자 스타일 변경/ }).click();
  await styleMenu.getByRole('menuitemradio', { name: '보조' }).click();
  await expect(page.locator('.face-column[data-face="front"] .block-row').first()).toContainText(
    '보조'
  );

  if (isPhone) {
    await page
      .getByRole('group', { name: '편집 또는 미리보기' })
      .getByRole('button', { name: '미리보기', exact: true })
      .click();
    await expect(page.locator('.preview-pane')).toBeVisible();
  }
  await expect(page.getByRole('region', { name: '미리보기' })).toContainText('1 / 1');
  if (isPhone) {
    await page
      .getByRole('group', { name: '편집 또는 미리보기' })
      .getByRole('button', { name: '편집', exact: true })
      .click();
  }
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
  await expect
    .poll(async () => {
      const types = await localRows<NoteTypeRow>(page, 'note_type');
      return types.find((row) => row.id === custom.typeId)?.current_version_id ?? '';
    })
    .not.toBe(custom.versionId);

  const types = await localRows<NoteTypeRow>(page, 'note_type');
  const current = types.find((row) => row.id === custom.typeId)!;
  const versions = (await localRows<NoteTypeVersionRow>(page, 'note_type_version')).filter(
    (row) => row.type_id === custom.typeId
  );
  expect(versions).toHaveLength(2);
  const saved = versions.find((row) => row.id === current.current_version_id)!
    .definition as NoteTypeDefinition;
  const template = saved.templates[0]!;
  expect(template.mode).toBe('blocks');
  if (template.mode === 'blocks') {
    expect(template.front.map((block) => block.field_id)).toEqual(['example', 'word']);
    expect(template.front[0]?.style).toBe('secondary');
  }
  await expectNoHorizontalOverflow(page);
});

test('C11b templates: HTML/CSS edit updates the CardView preview and diagnostics', async ({
  context
}, testInfo) => {
  test.setTimeout(90_000);
  const isPhone = testInfo.project.name.includes('phone');
  const typeName = unique('C11b HTML Type');
  const custom = await seedCustomType({ name: typeName, definition: BASE_TEMPLATE });
  const page = await openWithSession(context, { name: 'C11b html device' });
  await waitForHome(page);
  await openTemplateTab(page, custom.typeId, typeName);

  await page
    .getByRole('group', { name: '템플릿 방식' })
    .getByRole('button', { name: 'HTML/CSS', exact: true })
    .click();
  await expect(page.getByRole('tab', { name: '앞면 HTML' })).toBeVisible();
  await expect(page.locator('aside[aria-label="필드 삽입"]')).toBeVisible();
  await expect(page.locator('section[aria-label="코드 편집"]')).toBeVisible();
  await expect(page.locator('section[aria-label="미리보기"]')).toHaveCount(1);

  const marker = unique('HTMLFRONT');
  const frontArea = page.getByRole('textbox', { name: '앞면 HTML' });
  await frontArea.fill(`<div style="color: red">{{단어}} ${marker}</div>`);
  await expect(page.locator('.gutter span')).toHaveCount(1);

  const issues = page.getByRole('region', { name: '오류와 경고' });
  await expect(issues).toContainText('오류 0 · 경고 1');
  await expect(issues).toContainText('앞면 HTML 1행');
  await expect(issues).toContainText('style 속성은 제거됩니다');

  if (isPhone) {
    await page
      .getByRole('group', { name: '편집/미리보기 전환' })
      .getByRole('button', { name: '미리보기', exact: true })
      .click();
  }
  const previewHost = page.locator('section[aria-label="미리보기"] .card-host').first();
  await expect
    .poll(async () => previewHost.evaluate((element) => element.shadowRoot?.textContent ?? ''), {
      timeout: 10_000
    })
    .toContain(marker);
  await expectNoHorizontalOverflow(page);
});
