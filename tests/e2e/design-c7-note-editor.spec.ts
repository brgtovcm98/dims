import { expect, test } from '@playwright/test';
import type { NoteRow } from '../../src/lib/client/db/tables.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  expectNoHorizontalOverflow,
  fillField,
  localRows,
  openWithSession,
  saveNote,
  seedCustomType,
  seedDeck,
  seedNote,
  unique
} from './helpers';

test('C7 new note live preview updates and saves from the header', async ({
  context
}, testInfo) => {
  const deckName = unique('C7 Deck');
  const deckId = await seedDeck({ name: deckName });
  const front = unique('C7 front');
  const back = unique('C7 back');
  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes/new' });
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('.editor-header h1')).toHaveCSS('color', 'rgb(20, 20, 20)');
  const fieldBoxHeight = await page
    .locator('.field-box')
    .evaluate((element) => element.getBoundingClientRect().height);
  if (isPhone) {
    const layout = await page
      .locator('.field-box .field')
      .first()
      .evaluate((element) => {
        const label = element.querySelector('.field-label')!.getBoundingClientRect();
        const textarea = element.querySelector('textarea')!;
        const box = textarea.getBoundingClientRect();
        const style = getComputedStyle(textarea);
        const fieldStyle = getComputedStyle(element);
        return {
          stacked: box.top >= label.bottom,
          fullWidth: Math.abs(box.width - element.getBoundingClientRect().width) < 1,
          radius: style.borderTopLeftRadius,
          borderWidth: style.borderTopWidth,
          paddingTop: style.paddingTop,
          fieldBorder: fieldStyle.borderTopWidth
        };
      });
    expect(fieldBoxHeight).toBeLessThan(380);
    expect(layout).toEqual({
      stacked: true,
      fullWidth: true,
      radius: '12px',
      borderWidth: '1px',
      paddingTop: '10px',
      fieldBorder: '0px'
    });
  } else {
    expect(fieldBoxHeight).toBeGreaterThanOrEqual(405);
    expect(fieldBoxHeight).toBeLessThanOrEqual(412);
  }
  await page.getByLabel('노트 유형').selectOption('basic');
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, 'front', `${front} **bold**`);
  await fillField(page, 'back', back);

  if (isPhone) {
    await page.getByRole('tab', { name: '미리보기', exact: true }).click();
  }
  const preview = page.getByRole('region', { name: '카드 미리보기' });
  await expect(preview).toContainText(front, { timeout: 10_000 });
  await expect(preview).toContainText('앞면 → 뒷면');
  await expect(preview).toContainText('1장');
  if (isPhone) {
    await page.getByRole('tab', { name: '편집', exact: true }).click();
  }

  await saveNote(page);
  await expect(page.locator('#field-front')).toHaveValue('');
  const rows = await localRows<NoteRow>(page, 'note');
  const saved = rows.find((row) => row.fields.front?.includes(front));
  expect(saved).toBeTruthy();
  expect(saved?.fields.back).toBe(back);
  expect(saved?.deck_id).toBe(deckId);
  await expectNoHorizontalOverflow(page);
});

test('C7 custom 9-field editor keeps compact desktop density, phone stack and template direction select', async ({
  context
}, testInfo) => {
  test.setTimeout(90_000);
  const deckId = await seedDeck({ name: unique('C7 Custom Deck') });
  const definition: NoteTypeDefinition = {
    fields: [
      { id: 'word', name: '단어', kind: 'markdown', required: true },
      { id: 'reading', name: '읽는 법', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
      { id: 'sentence', name: '예문', kind: 'markdown', required: false },
      { id: 'translation', name: '예문 해석', kind: 'markdown', required: false },
      { id: 'pos', name: '품사', kind: 'markdown', required: false },
      { id: 'image', name: '이미지', kind: 'markdown', required: false },
      { id: 'audio', name: '발음', kind: 'markdown', required: false },
      { id: 'memo', name: '메모', kind: 'markdown', required: false }
    ],
    sort_field_id: 'word',
    templates: [
      {
        id: 't1',
        name: '단어 → 뜻',
        mode: 'blocks',
        front: [{ field_id: 'word', style: 'title' }],
        back: [{ field_id: 'meaning', style: 'body' }]
      },
      {
        id: 't2',
        name: '뜻 → 단어',
        mode: 'blocks',
        front: [{ field_id: 'meaning', style: 'title' }],
        back: [{ field_id: 'word', style: 'body' }]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({
    name: unique('C7 일본어 단어'),
    definition
  });
  const { noteId } = await seedNote({
    deckId,
    notetype: custom.typeId,
    versionId: custom.versionId,
    definition,
    fields: {
      word: '見直す',
      reading: 'みなおす',
      meaning: '다시 검토하다',
      sentence: 'もう一度、計画を見直す。',
      translation: '계획을 다시 한번 검토한다.',
      pos: '동사'
    },
    tags: ['일본어::n2', '동사']
  });
  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes/new' });
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.locator('#note-type').selectOption(custom.typeId);
  await expect(page.locator('.field-box .field')).toHaveCount(9);
  if (isPhone) {
    const fields = await page.locator('.field-box .field').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        const label = element.querySelector('.field-label')!.getBoundingClientRect();
        const textarea = element.querySelector('textarea')!;
        const textareaBox = textarea.getBoundingClientRect();
        const style = getComputedStyle(textarea);
        return {
          stacked: textareaBox.top >= label.bottom,
          fullWidth: Math.abs(textareaBox.width - box.width) < 1,
          radius: style.borderTopLeftRadius,
          border: style.borderTopWidth
        };
      })
    );
    expect(fields).toHaveLength(9);
    expect(
      fields.every(
        (field) =>
          field.stacked && field.fullWidth && field.radius === '12px' && field.border === '1px'
      )
    ).toBe(true);
  } else {
    const heights = await page
      .locator('.field-box .field')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    expect(heights).toEqual(Array(9).fill(50));
    const metrics = await page.evaluate(() => {
      const box = document.querySelector('.field-box')!.getBoundingClientRect();
      const tags = document.querySelector('.tags')!.getBoundingClientRect();
      const label = document.querySelector('.field-box .field-label')!.getBoundingClientRect();
      return {
        boxHeight: box.height,
        boxWidth: box.width,
        tagsBottom: tags.bottom,
        labelWidth: label.width
      };
    });
    expect(metrics.boxHeight).toBe(500);
    expect(metrics.boxWidth).toBe(508);
    expect(metrics.tagsBottom).toBeLessThan(900);
    expect(metrics.labelWidth).toBe(107);
  }

  await page.goto(`/notes/${noteId}`);
  await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('.editor-header h1')).toHaveCSS('color', 'rgb(20, 20, 20)');
  if (isPhone) {
    await page.getByRole('tab', { name: '미리보기', exact: true }).click();
  }
  const templateSelect = page.locator('select[aria-label="템플릿 방향"]');
  await expect(templateSelect.locator('option')).toHaveText(['단어 → 뜻', '뜻 → 단어']);
  await expect(page.getByRole('button', { name: '이전 카드', exact: true })).toHaveCount(0);
  await templateSelect.selectOption({ label: '뜻 → 단어' });
  await expect(templateSelect).toHaveValue('1');
  await expectNoHorizontalOverflow(page);
});

test('C7 unsaved page edits ask before browser back and keep values on cancel', async ({
  context
}) => {
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.locator('.notes-screen .head-actions a.primary').click();
  await expect(page).toHaveURL(/\/notes\/new$/);
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible();
  const value = unique('C7 unsaved back');
  await fillField(page, 'front', value);

  await page.goBack();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '저장하지 않은 변경' })).toBeVisible();
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/notes\/new$/);
  await expect(page.locator('#field-front')).toHaveValue(value);

  await page.goBack();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '나가기', exact: true }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
});

test('C7 dangerous delete dialog starts on cancel so Enter does not delete', async ({
  context
}) => {
  const deckId = await seedDeck({ name: unique('C7 Delete Guard Deck') });
  const front = unique('C7 delete guard note');
  const { noteId } = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'delete guard back' }
  });
  const page = await openWithSession(context, { path: `/notes/${noteId}` });
  await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('#field-front')).toHaveValue(front);

  await page.getByRole('button', { name: '노트 삭제', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '노트를 삭제할까요?' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible();
  const rows = await localRows<NoteRow>(page, 'note');
  expect(rows.find((row) => row.id === noteId)?.deleted_at).toBeNull();
});

test('C7 phone edit/preview tabs keep entered values', async ({ context }, testInfo) => {
  const page = await openWithSession(context, { path: '/notes/new' });
  await expect(page.getByRole('heading', { name: '노트 추가', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const value = unique('C7 tab value');
  await fillField(page, 'front', value);
  const tablist = page.getByRole('tablist', { name: '편집/미리보기 전환' });

  if (testInfo.project.name.includes('phone')) {
    await expect(tablist).toBeVisible();
    await page.getByRole('tab', { name: '미리보기', exact: true }).click();
    await expect(page.getByRole('region', { name: '카드 미리보기' })).toBeVisible();
    await expect(page.locator('#field-front')).toBeHidden();
    await page.getByRole('tab', { name: '편집', exact: true }).click();
    await expect(page.locator('#field-front')).toHaveValue(value);
  } else {
    await expect(tablist).toBeHidden();
    await expect(page.locator('#field-front')).toHaveValue(value);
    await expect(page.getByRole('region', { name: '카드 미리보기' })).toBeVisible();
  }
  await expectNoHorizontalOverflow(page);
});
