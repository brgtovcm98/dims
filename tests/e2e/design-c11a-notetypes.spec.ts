import { expect, test } from '@playwright/test';
import type { NoteTypeRow, NoteTypeVersionRow } from '../../src/lib/client/db/tables.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  expectNoHorizontalOverflow,
  fillField,
  localRows,
  openWithSession,
  saveNote,
  seedDeck,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

async function renameField(
  page: import('@playwright/test').Page,
  oldName: string,
  newName: string
) {
  await page.getByRole('button', { name: `${oldName} 표시 이름 편집`, exact: true }).click();
  const input = page.getByLabel(`${oldName} 표시 이름`, { exact: true });
  await input.fill(newName);
  await page.keyboard.press('Enter');
  await expect(page.locator(`button[aria-label="${newName} 표시 이름 편집"]`)).toBeVisible();
}

test('C11a note types: list sections, new type, fields table and new version confirm', async ({
  context
}) => {
  test.setTimeout(90_000);
  const isPhone = test.info().project.name.includes('phone');
  const deckName = unique('C11a Deck');
  const deckId = await seedDeck({ name: deckName });
  const typeName = unique('C11a Type');

  const page = await openWithSession(context, { name: 'C11a device' });
  await waitForHome(page);
  await waitForDeck(page, deckName);

  await page.goto('/note-types');
  await expect(page).toHaveURL(/\/settings\?tab=types$/);
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(page.locator('.types-page h1')).toHaveCount(0);
  await expect(page.locator('section[aria-label="사용자 정의"]')).toBeVisible();
  await expect(page.locator('section[aria-label="기본 제공"]')).toBeVisible();
  await expect(page.locator('section[aria-label="기본 제공"] .builtin-row')).toHaveCount(4);
  await expect(page.locator('section[aria-label="기본 제공"]')).toContainText(
    '기본 유형은 복제해서 편집할 수 있습니다.'
  );
  await expectNoHorizontalOverflow(page);

  await page
    .getByRole('link', { name: isPhone ? /새 유형/ : /새 유형 만들기/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/note-types\/new$/);
  await expect(page.getByRole('heading', { name: '새 노트 유형' })).toBeVisible();
  await expect(page.getByLabel('유형 이름')).toBeVisible();
  const startMethod = page.getByLabel('시작 방식');
  await expect(startMethod.locator('option')).toHaveText(['직접 구성']);
  await page.getByLabel('유형 이름').fill(typeName);

  await renameField(page, '앞면', '단어');
  await renameField(page, '뒷면', '뜻');
  const format = page.getByLabel('단어 형식');
  await expect(format.locator('option')).toHaveText(['텍스트', '이미지', '오디오']);
  await expect(format).toHaveValue('markdown');

  await page.getByRole('button', { name: '+ 필드 추가', exact: true }).click();
  const addDialog = page.getByRole('dialog');
  await addDialog.getByLabel('필드 이름').fill('예문');
  await addDialog.getByRole('button', { name: '추가', exact: true }).click();
  await expect(addDialog).toBeHidden();
  await expect(page.locator('table tbody tr')).toHaveCount(3);

  await page.locator('button[aria-label="예문 필드 메뉴"]').click();
  await page.getByRole('menuitem', { name: '예문 위로 이동', exact: true }).click();
  await expect(page.locator('table tbody tr .field-name')).toHaveText(['단어', '예문', '뜻']);

  const firstTemplate = page.locator('section[aria-label="첫 카드 템플릿"]');
  await expect(firstTemplate.locator('.card-host')).toHaveCount(2);
  await expect(firstTemplate).toContainText('단어');
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: '유형 만들기', exact: true }).click();
  await expect(page).toHaveURL(/\/note-types\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  const typeId = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByRole('button', { name: '필드', exact: true })).toContainText('3');
  await expect(page.getByRole('button', { name: '카드 템플릿', exact: true })).toContainText('1');

  const types = await localRows<NoteTypeRow>(page, 'note_type');
  const createdType = types.find((row) => row.id === typeId)!;
  const versions = await localRows<NoteTypeVersionRow>(page, 'note_type_version');
  const definition = versions.find((row) => row.id === createdType.current_version_id)!
    .definition as NoteTypeDefinition;
  const fieldId = (name: string) => definition.fields.find((field) => field.name === name)!.id;

  // Create one note so saving a new version goes through the confirm dialog.
  await page.goto('/notes/new');
  await page.getByLabel('노트 유형').selectOption(typeId);
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, fieldId('단어'), unique('단어'));
  await fillField(page, fieldId('뜻'), '뜻');
  await fillField(page, fieldId('예문'), '예문');
  await saveNote(page);

  await page.goto(`/note-types/${typeId}`);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  await page.getByRole('button', { name: '+ 필드 추가', exact: true }).click();
  const secondDialog = page.getByRole('dialog');
  await secondDialog.getByLabel('필드 이름').fill('메모');
  await secondDialog.getByRole('button', { name: '추가', exact: true }).click();
  await expect(secondDialog).toBeHidden();
  await expect(page.locator('table tbody tr')).toHaveCount(4);

  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  const saveDialog = page.getByRole('dialog');
  await expect(saveDialog.getByRole('heading', { name: '새 버전으로 저장할까요?' })).toBeVisible();
  await expect(saveDialog).toContainText(`${typeName} · v1 → v2`);
  await expect(saveDialog.locator('.save-stats')).toContainText('기존 노트 1개 · v1 유지');
  await expect(saveDialog.locator('.save-stats')).toContainText('새로 만드는 노트부터');
  await expect(saveDialog.locator('.save-changes')).toContainText('필드 추가: 메모');
  await expect(saveDialog.locator('details.save-details summary')).toHaveText('자세히');
  await expect(saveDialog.locator('details.save-details')).toContainText('바뀐 필드·템플릿');
  await expect(saveDialog.locator('details.save-details')).toContainText(
    '제외될 필드나 템플릿이 없습니다'
  );
  await expectNoHorizontalOverflow(page);
  await saveDialog.getByRole('button', { name: '새 버전 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();

  await page.goto('/note-types');
  await expect(page).toHaveURL(/\/settings\?tab=types$/);
  await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  const customCard = page.locator('li.type-row').filter({ hasText: typeName });
  await expect(customCard).toBeVisible();
  if (!isPhone) {
    await expect(customCard.getByRole('link', { name: /노트 추가/ })).toHaveAttribute(
      'href',
      '/notes/new'
    );
    await expect(customCard.getByRole('link', { name: '유형 편집', exact: true })).toHaveAttribute(
      'href',
      `/note-types/${typeId}`
    );
  }
  await customCard.getByRole('button', { name: `${typeName} 유형 메뉴` }).click();
  const menu = customCard.locator('.menu-pop');
  await expect(menu.getByRole('menuitem')).toHaveText(['이름 변경', '복제', '삭제']);
  await expect(menu.getByRole('menuitem', { name: '삭제', exact: true })).toBeDisabled();
  await expectNoHorizontalOverflow(page);
});
