import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  CardRow,
  NoteRow,
  NoteTypeRow,
  NoteTypeVersionRow,
  ReviewLogRow
} from '../../src/lib/client/db/tables.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  fillField,
  goOffline,
  goOnline,
  localOutbox,
  localRows,
  openDeviceContext,
  openSecondDevice,
  openWithSession,
  rateCurrent,
  resetServerSettings,
  saveNote,
  seedCustomType,
  seedDeck,
  seedNote,
  serverCardRow,
  serverCardRows,
  serverNoteRow,
  serverNoteTypeRow,
  serverNoteTypeVersionRows,
  serverReviewLogRows,
  syncNowAndWait,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

const STUDY_CARD_SELECTOR = '[role="group"][aria-label="학습 카드 (탭하면 정답 보기)"] .card-host';
const PREVIEW_CARD_SELECTOR = 'section[aria-label="미리보기"] .card-host';

test.beforeEach(async () => {
  await resetServerSettings();
});

test.afterEach(async () => {
  await resetServerSettings();
});

async function addFieldViaDialog(page: Page, name: string, required: boolean): Promise<void> {
  await page.getByRole('button', { name: '+ 필드 추가', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '필드 추가' })).toBeVisible();
  await dialog.getByLabel('필드 이름').fill(name);
  if (required) await dialog.getByLabel('필수 필드').check();
  await dialog.getByRole('button', { name: '추가', exact: true }).click();
  await expect(dialog).toBeHidden();
}

function fieldRow(page: Page, fieldName: string): Locator {
  return page.locator('table tbody tr').filter({
    has: page.locator(`button[aria-label="${fieldName} 표시 이름 편집"]`)
  });
}

async function renameField(page: Page, oldName: string, newName: string): Promise<void> {
  await page.getByRole('button', { name: `${oldName} 표시 이름 편집`, exact: true }).click();
  const input = page.getByLabel(`${oldName} 표시 이름`, { exact: true });
  await input.fill(newName);
  await page.keyboard.press('Enter');
  await expect(page.locator(`button[aria-label="${newName} 표시 이름 편집"]`)).toBeVisible();
}

async function fieldMenuAction(
  page: Page,
  fieldName: string,
  action: '삭제' | '위로 이동' | '아래로 이동'
): Promise<void> {
  await page.locator(`button[aria-label="${fieldName} 필드 메뉴"]`).click();
  await page.getByRole('menuitem', { name: `${fieldName} ${action}`, exact: true }).click();
}

async function openTemplatesTab(page: Page): Promise<void> {
  await page.getByRole('button', { name: '카드 템플릿', exact: true }).click();
  await expect(page.getByRole('region', { name: '카드 템플릿' })).toBeVisible();
}

async function renameTemplate(page: Page, name: string): Promise<void> {
  const menuTrigger = page.getByRole('button', { name: '템플릿 메뉴', exact: true });
  await menuTrigger.click();
  const input = page.getByRole('textbox', { name: '방향 이름' });
  await input.fill(name);
  await expect(input).toHaveValue(name);
  await menuTrigger.click();
}

async function paletteAddBlock(
  page: Page,
  fieldName: string,
  face: 'front' | 'back'
): Promise<void> {
  const row = page.locator('li.field-row').filter({
    has: page.locator(`[role="group"][aria-label="${fieldName} 필드"]`)
  });
  await expect(row).toBeVisible();
  await row
    .getByRole('button', {
      name: face === 'front' ? '앞면에 추가' : '뒷면에 추가',
      exact: true
    })
    .click();
}

async function blockMenuAction(
  page: Page,
  fieldName: string,
  face: 'front' | 'back',
  action: string
): Promise<void> {
  const faceLabel = face === 'front' ? '앞면' : '뒷면';
  await page
    .locator(`.face-column[data-face="${face}"] .block-row`)
    .getByRole('button', { name: `${fieldName} ${faceLabel} 블록 메뉴`, exact: true })
    .click();
  await page
    .locator('.block-menu .menu-pop')
    .getByRole('menuitem', { name: new RegExp(action) })
    .click();
}

async function removeBlock(page: Page, fieldName: string, face: 'front' | 'back'): Promise<void> {
  await blockMenuAction(page, fieldName, face, '블록 제거');
}

async function readCurrentType(
  page: Page,
  typeId: string
): Promise<{ type: NoteTypeRow; versionId: string; definition: NoteTypeDefinition }> {
  const types = await localRows<NoteTypeRow>(page, 'note_type');
  const type = types.find((row) => row.id === typeId);
  if (!type) throw new Error(`note_type ${typeId} not found locally`);
  const versions = await localRows<NoteTypeVersionRow>(page, 'note_type_version');
  const version = versions.find((row) => row.id === type.current_version_id);
  if (!version) throw new Error(`note_type_version ${type.current_version_id} not found locally`);
  return {
    type,
    versionId: type.current_version_id,
    definition: version.definition as NoteTypeDefinition
  };
}

async function syncFromHome(page: Page): Promise<void> {
  await page.goto('/');
  await waitForHome(page);
  await syncNowAndWait(page);
}

async function createJapaneseWordType(page: Page): Promise<{
  typeId: string;
  typeName: string;
  versionId: string;
  definition: NoteTypeDefinition;
  fields: Record<string, string>;
}> {
  const typeName = unique('일본어 단어');

  await page.goto('/note-types/new');
  await expect(page.getByRole('heading', { name: '새 노트 유형' })).toBeVisible();
  await page.getByLabel('유형 이름').fill(typeName);

  await renameField(page, '앞면', '단어');
  await renameField(page, '뒷면', '읽는 법');
  await page.getByLabel('읽는 법 필수', { exact: true }).check();
  await addFieldViaDialog(page, '뜻', true);
  await addFieldViaDialog(page, '예문', false);
  await addFieldViaDialog(page, '예문 해석', false);

  await page.getByRole('button', { name: '유형 만들기', exact: true }).click();
  await expect(page).toHaveURL(/\/note-types\/[0-9a-z-]+$/);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  const typeId = new URL(page.url()).pathname.split('/').pop()!;
  const initial = await readCurrentType(page, typeId);

  await openTemplatesTab(page);

  // 1. 단어 → 뜻: front [단어, 예문], back [읽는 법, 뜻, 예문 해석]
  await renameTemplate(page, '단어 → 뜻');
  await paletteAddBlock(page, '예문', 'front');
  await paletteAddBlock(page, '뜻', 'back');
  await paletteAddBlock(page, '예문 해석', 'back');

  // 2. 뜻 → 단어: front [뜻], back [단어, 읽는 법]
  await page.getByRole('button', { name: '+ 템플릿 추가', exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '템플릿 선택' }).locator('option:checked')
  ).toHaveText('새 방향');
  await renameTemplate(page, '뜻 → 단어');
  await removeBlock(page, '단어', 'front');
  await paletteAddBlock(page, '뜻', 'front');
  await removeBlock(page, '읽는 법', 'back');
  await paletteAddBlock(page, '단어', 'back');
  await paletteAddBlock(page, '읽는 법', 'back');

  // 3. 단어 → 읽기: 새 방향의 기본 배치(sort field front, next field back)를 그대로 사용
  await page.getByRole('button', { name: '+ 템플릿 추가', exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '템플릿 선택' }).locator('option:checked')
  ).toHaveText('새 방향');
  await renameTemplate(page, '단어 → 읽기');

  // 4. 예문 → 해석: front [예문], back [예문 해석]
  await page.getByRole('button', { name: '+ 템플릿 추가', exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '템플릿 선택' }).locator('option:checked')
  ).toHaveText('새 방향');
  await renameTemplate(page, '예문 → 해석');
  await removeBlock(page, '단어', 'front');
  await removeBlock(page, '읽는 법', 'back');
  await paletteAddBlock(page, '예문', 'front');
  await paletteAddBlock(page, '예문 해석', 'back');

  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
  await expect
    .poll(async () => (await readCurrentType(page, typeId)).versionId)
    .not.toBe(initial.versionId);

  const current = await readCurrentType(page, typeId);
  const fields = Object.fromEntries(
    current.definition.fields.map((field) => [field.name, field.id])
  );
  return {
    typeId,
    typeName,
    versionId: current.versionId,
    definition: current.definition,
    fields
  };
}

test('P09 13: Japanese word type creates four cards and clearing 예문 해석 drops only that direction', async ({
  context
}) => {
  test.setTimeout(90_000);
  const deckName = unique('P09 13 Deck');
  const deckId = await seedDeck({ name: deckName });
  const page = await openWithSession(context, { name: 'P09 13 device' });
  await waitForHome(page);
  await waitForDeck(page, deckName);

  const typeInfo = await createJapaneseWordType(page);
  const { fields } = typeInfo;
  expect(typeInfo.definition.templates.map((template) => template.name)).toEqual([
    '단어 → 뜻',
    '뜻 → 단어',
    '단어 → 읽기',
    '예문 → 해석'
  ]);

  await syncFromHome(page);
  await expect
    .poll(async () => (await serverNoteTypeVersionRows(typeInfo.typeId)).length, {
      timeout: 20_000
    })
    .toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => (await serverNoteTypeRow(typeInfo.typeId))?.currentVersionId ?? null, {
      timeout: 20_000
    })
    .toBe(typeInfo.versionId);

  const word = unique('単語');
  const reading = unique('よみ');
  const meaning = unique('뜻');
  const example = unique('例文');
  const translation = unique('訳');

  await page.goto('/notes/new');
  await expect(page.getByLabel('노트 유형')).toBeVisible();
  await page.getByLabel('노트 유형').selectOption(typeInfo.typeId);
  await page.getByLabel('덱').selectOption(deckId);
  await expect(page.locator(`#field-${fields['단어']}`)).toBeVisible();
  await fillField(page, fields['단어'], word);
  await fillField(page, fields['읽는 법'], reading);
  await fillField(page, fields['뜻'], meaning);
  await fillField(page, fields['예문'], example);
  await fillField(page, fields['예문 해석'], translation);
  const isPhone = test.info().project.name === 'phone-chromium';
  if (isPhone) await page.getByRole('tab', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('region', { name: '카드 미리보기' })).toContainText('4장');
  if (isPhone) await page.getByRole('tab', { name: '편집', exact: true }).click();
  await saveNote(page);

  await expect
    .poll(async () =>
      (await localRows<NoteRow>(page, 'note')).some(
        (row) =>
          row.notetype === typeInfo.typeId &&
          row.deleted_at === null &&
          row.fields[fields['단어']] === word
      )
    )
    .toBe(true);
  const note = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.notetype === typeInfo.typeId && row.fields[fields['단어']] === word
  )!;

  const localCards = await localRows<CardRow>(page, 'card');
  const activeBefore = localCards.filter(
    (row) => row.note_id === note.id && row.deleted_at === null
  );
  const templateIds = typeInfo.definition.templates.map((template) => template.id);
  expect(activeBefore).toHaveLength(4);
  expect(new Set(activeBefore.map((row) => row.template_id))).toEqual(new Set(templateIds));

  const translationTemplate = typeInfo.definition.templates.find(
    (template) => template.name === '예문 → 해석'
  )!;
  const translationCard = activeBefore.find((row) => row.template_id === translationTemplate.id)!;
  const otherCardIds = activeBefore
    .filter((row) => row.id !== translationCard.id)
    .map((row) => row.id)
    .sort();

  await syncNowAndWait(page);
  await expect
    .poll(
      async () => (await serverCardRows(note.id)).filter((row) => row.deletedAt === null).length,
      { timeout: 20_000 }
    )
    .toBe(4);
  const serverNoteBefore = await serverNoteRow(note.id);
  expect(serverNoteBefore?.fields[fields['예문 해석']]).toBe(translation);

  await page.goto(`/notes/${note.id}`);
  await expect(page.getByRole('heading', { name: '노트 편집' })).toBeVisible();
  await expect(page.locator(`#field-${fields['예문 해석']}`)).toHaveValue(translation);
  await fillField(page, fields['예문 해석'], '');
  if (isPhone) await page.getByRole('tab', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('region', { name: '카드 미리보기' })).toContainText('3장');
  if (isPhone) await page.getByRole('tab', { name: '편집', exact: true }).click();
  await saveNote(page);

  const localCardsAfter = await localRows<CardRow>(page, 'card');
  const activeAfter = localCardsAfter.filter(
    (row) => row.note_id === note.id && row.deleted_at === null
  );
  expect(activeAfter.map((row) => row.id).sort()).toEqual(otherCardIds);
  expect(localCardsAfter.find((row) => row.id === translationCard.id)?.deleted_at).not.toBeNull();

  await syncNowAndWait(page);
  await expect
    .poll(
      async () => (await serverCardRows(note.id)).filter((row) => row.deletedAt === null).length,
      { timeout: 20_000 }
    )
    .toBe(3);
  const serverCardsAfter = await serverCardRows(note.id);
  expect(
    new Set(serverCardsAfter.filter((row) => row.deletedAt === null).map((row) => row.id))
  ).toEqual(new Set(otherCardIds));
  expect(serverCardsAfter.find((row) => row.id === translationCard.id)?.deletedAt).not.toBeNull();
  const serverNoteAfter = await serverNoteRow(note.id);
  expect(serverNoteAfter?.fields[fields['예문 해석']]).toBe('');
  expect(serverNoteAfter?.fields[fields['단어']]).toBe(word);
});

test('P09 14: renamed/reordered fields save a confirmed new version and D11 keeps values, card IDs and reviews', async ({
  context
}) => {
  test.setTimeout(120_000);
  const typeName = unique('P09 14 Type');
  const definition: NoteTypeDefinition = {
    fields: [
      { id: 'front', name: '앞면', kind: 'markdown', required: true },
      { id: 'back', name: '뒷면', kind: 'markdown', required: true },
      { id: 'memo', name: '메모', kind: 'markdown', required: false }
    ],
    sort_field_id: 'front',
    templates: [
      {
        id: 't-forward',
        name: '정방향',
        mode: 'blocks',
        front: [{ field_id: 'front', style: 'body' }],
        back: [
          { field_id: 'back', style: 'body' },
          { field_id: 'memo', style: 'secondary' }
        ]
      },
      {
        id: 't-reverse',
        name: '역방향',
        mode: 'blocks',
        front: [{ field_id: 'back', style: 'body' }],
        back: [{ field_id: 'front', style: 'body' }]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({ name: typeName, definition });
  const deckName = unique('P09 14 Deck');
  const deckId = await seedDeck({ name: deckName });
  const frontValue = unique('P09-14-front');
  const backValue = unique('P09-14-back');
  const memoValue = unique('P09-14-memo');
  const seeded = await seedNote({
    deckId,
    notetype: custom.typeId,
    versionId: custom.versionId,
    definition,
    fields: { front: frontValue, back: backValue, memo: memoValue },
    tags: ['p09-14'],
    cardOverrides: { state: 2, dueAt: Date.now() }
  });

  const page = await openWithSession(context, { name: 'P09 14 device' });
  await waitForHome(page);
  await waitForDeck(page, deckName);

  await page.goto(`/study/${deckId}`);
  await expect(page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' })).toBeVisible();
  await rateCurrent(page, '쉬움');
  // The phone study header has no sync status button; trigger the manual sync from home.
  if (test.info().project.name.includes('phone')) {
    await page.goto('/');
    await waitForHome(page);
  }
  await syncNowAndWait(page);

  const originalNote = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.id === seeded.noteId
  )!;
  expect(originalNote.version_id).toBe(custom.versionId);
  const cardsBefore = (await localRows<CardRow>(page, 'card'))
    .filter((row) => row.note_id === seeded.noteId && row.deleted_at === null)
    .sort((left, right) => left.id.localeCompare(right.id));
  expect(cardsBefore).toHaveLength(2);
  const cardIdsBefore = cardsBefore.map((row) => row.id);
  const reviewedCard = cardsBefore.find((row) => row.reps > 0) ?? cardsBefore[0]!;
  const scheduleBefore = Object.fromEntries(
    cardsBefore.map((row) => [
      row.id,
      {
        state: row.state,
        due_at: row.due_at,
        stability: row.stability,
        stability_fast: row.stability_fast,
        difficulty: row.difficulty,
        step: row.step,
        reps: row.reps,
        lapses: row.lapses,
        last_review_at: row.last_review_at
      }
    ])
  );
  const reviewLogsBefore = (await localRows<ReviewLogRow>(page, 'review_log'))
    .filter((row) => cardIdsBefore.includes(row.card_id))
    .sort((left, right) => left.id.localeCompare(right.id));
  expect(reviewLogsBefore.length).toBeGreaterThanOrEqual(1);
  expect((await serverReviewLogRows(reviewedCard.id)).length).toBe(1);

  await page.goto(`/note-types/${custom.typeId}`);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();

  const backRow = fieldRow(page, '뒷면');
  await expect(backRow).toBeVisible();
  await fieldMenuAction(page, '뒷면', '삭제');
  await expect(page.getByRole('alert')).toContainText('"뒷면" 필드를 참조하는 템플릿이 있습니다');
  await expect(page.locator('table tbody tr')).toHaveCount(3);

  const frontRow = fieldRow(page, '앞면');
  await expect(frontRow).toBeVisible();
  await fieldMenuAction(page, '앞면', '삭제');
  await expect(page.getByRole('alert')).toContainText(
    '"앞면" 필드는 정렬 기준이라 삭제할 수 없습니다'
  );
  await expect(page.locator('table tbody tr')).toHaveCount(3);

  await renameField(page, '앞면', '표제어');
  await fieldMenuAction(page, '뒷면', '아래로 이동');
  await addFieldViaDialog(page, '예문', true);
  await expect(page.locator('table tbody tr')).toHaveCount(4);

  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  const saveDialog = page.getByRole('dialog');
  await expect(saveDialog.getByRole('heading', { name: '새 버전으로 저장할까요?' })).toBeVisible();
  await expect(saveDialog).toContainText('v2');
  await expect(saveDialog).toContainText('기존 노트 1개 · v1 유지');
  await expect(saveDialog).toContainText('새로 만드는 노트부터');
  await expect(saveDialog).toContainText('바뀐 필드·템플릿');
  await expect(saveDialog).toContainText('이름 "앞면" → "표제어"');
  await expect(saveDialog).toContainText('필드 추가: 예문');
  await expect(saveDialog).toContainText('필드 순서 변경');
  await expect(saveDialog).toContainText('표제어 → 메모 → 뒷면 → 예문');
  await expect(saveDialog).toContainText('제외될 필드나 템플릿이 없습니다');
  await saveDialog.getByRole('button', { name: '새 버전 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
  await expect
    .poll(async () => (await readCurrentType(page, custom.typeId)).versionId)
    .not.toBe(custom.versionId);
  const versionV2 = await readCurrentType(page, custom.typeId);
  const newFieldId = versionV2.definition.fields.find((field) => field.name === '예문')!.id;

  await syncFromHome(page);
  await expect
    .poll(async () => (await serverNoteTypeRow(custom.typeId))?.currentVersionId ?? null, {
      timeout: 20_000
    })
    .toBe(versionV2.versionId);

  await page.goto(`/notes/${seeded.noteId}`);
  await expect(page.getByRole('heading', { name: '노트 편집' })).toBeVisible();
  await expect(page.getByText('새 버전이 있습니다.')).toBeVisible();
  await page.getByRole('button', { name: '새 버전 적용', exact: true }).click();

  const applyDialog = page.getByRole('dialog');
  await expect(applyDialog.getByRole('heading', { name: '새 버전을 적용할까요?' })).toBeVisible();
  await applyDialog.locator('summary', { hasText: '자세히' }).click();
  await expect(applyDialog).toContainText('값 이전');
  await expect(applyDialog).toContainText(frontValue);
  await expect(applyDialog).toContainText(backValue);
  await expect(applyDialog).toContainText(memoValue);
  await expect(applyDialog).toContainText('미입력 필수 필드');
  await expect(applyDialog).toContainText('예문');
  await applyDialog.getByRole('button', { name: '새 버전으로 편집', exact: true }).click();
  await expect(applyDialog).toBeHidden();
  await expect(page.getByText('새 버전 필드를 불러왔습니다.', { exact: false })).toBeVisible();
  await expect(page.locator(`#field-${newFieldId}`)).toHaveValue('');

  const noteStillOld = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.id === seeded.noteId
  )!;
  expect(noteStillOld.version_id).toBe(custom.versionId);

  await page.getByRole('button', { name: /^(변경 사항 저장|저장)$/ }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: '필수 필드를 입력하세요: 예문' })
  ).toBeVisible();
  const noteAfterBlocked = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.id === seeded.noteId
  )!;
  expect(noteAfterBlocked.version_id).toBe(custom.versionId);

  const exampleValue = unique('P09-14-example');
  await fillField(page, newFieldId, exampleValue);
  await page.getByRole('button', { name: /^(변경 사항 저장|저장)$/ }).click();
  await expect(applyDialog.getByRole('heading', { name: '새 버전을 적용할까요?' })).toBeVisible();
  const applySummary = applyDialog.locator('.apply-summary');
  await expect(applySummary).toContainText('유지');
  await expect(applySummary).toContainText('2장');
  await expect(applySummary).toContainText('생성');
  await expect(applySummary).toContainText('0장');
  await applyDialog.getByRole('button', { name: '버전 적용', exact: true }).click();
  await expect(applyDialog).toBeHidden();
  await expect(page.getByText('새 버전을 적용했습니다.', { exact: false })).toBeVisible();

  await expect
    .poll(async () => {
      const row = (await localRows<NoteRow>(page, 'note')).find(
        (item) => item.id === seeded.noteId
      );
      return row?.version_id ?? '';
    })
    .toBe(versionV2.versionId);

  const noteAfterApply = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.id === seeded.noteId
  )!;
  expect(noteAfterApply.fields).toEqual({
    front: frontValue,
    back: backValue,
    memo: memoValue,
    [newFieldId]: exampleValue
  });
  await expect(page.locator(`#field-${newFieldId}`)).toHaveValue(exampleValue);

  const cardsAfter = (await localRows<CardRow>(page, 'card'))
    .filter((row) => row.note_id === seeded.noteId && row.deleted_at === null)
    .sort((left, right) => left.id.localeCompare(right.id));
  expect(cardsAfter.map((row) => row.id)).toEqual(cardIdsBefore);
  for (const card of cardsAfter) {
    expect({
      state: card.state,
      due_at: card.due_at,
      stability: card.stability,
      stability_fast: card.stability_fast,
      difficulty: card.difficulty,
      step: card.step,
      reps: card.reps,
      lapses: card.lapses,
      last_review_at: card.last_review_at
    }).toEqual(scheduleBefore[card.id]);
  }
  const reviewLogsAfterApply = (await localRows<ReviewLogRow>(page, 'review_log'))
    .filter((row) => cardIdsBefore.includes(row.card_id))
    .sort((left, right) => left.id.localeCompare(right.id));
  expect(reviewLogsAfterApply).toEqual(reviewLogsBefore);

  await syncNowAndWait(page);
  await expect
    .poll(async () => (await serverNoteRow(seeded.noteId))?.versionId ?? null, {
      timeout: 20_000
    })
    .toBe(versionV2.versionId);
  const serverNote = await serverNoteRow(seeded.noteId);
  expect(serverNote?.fields).toEqual(noteAfterApply.fields);
  const serverCards = (await serverCardRows(seeded.noteId)).filter((row) => row.deletedAt === null);
  expect(serverCards.map((row) => row.id).sort()).toEqual([...cardIdsBefore].sort());
  const serverReviewed = await serverCardRow(reviewedCard.id);
  expect(serverReviewed?.state).toBe(scheduleBefore[reviewedCard.id]!.state);
  expect(serverReviewed?.reps).toBe(scheduleBefore[reviewedCard.id]!.reps);
  expect((await serverReviewLogRows(reviewedCard.id)).length).toBe(1);
});

test('P09 15: two devices create different versions offline and their notes keep rendering the original version', async ({
  browser,
  context
}) => {
  test.setTimeout(120_000);
  const typeName = unique('P09 15 Type');
  const definition: NoteTypeDefinition = {
    fields: [
      { id: 'word', name: '단어', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
      { id: 'memo', name: '메모', kind: 'markdown', required: false }
    ],
    sort_field_id: 'word',
    templates: [
      {
        id: 't-main',
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: 'word', style: 'body' }],
        back: [
          { field_id: 'meaning', style: 'body' },
          { field_id: 'memo', style: 'secondary' }
        ]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({ name: typeName, definition });
  const deckAName = unique('P09 15 Deck A');
  const deckBName = unique('P09 15 Deck B');
  const deckA = await seedDeck({ name: deckAName });
  const deckB = await seedDeck({ name: deckBName });

  const deviceA = await openDeviceContext(context, { name: 'P09 15 device A' });
  const deviceB = await openSecondDevice(browser, { name: 'P09 15 device B' });
  const pageA = deviceA.page;
  const pageB = deviceB.page;

  try {
    for (const page of [pageA, pageB]) {
      await waitForHome(page);
      await waitForDeck(page, deckAName);
      await waitForDeck(page, deckBName);
      await page.goto('/notes/new');
      await expect(page.getByLabel('노트 유형')).toBeVisible();
      await page.goto('/note-types');
      await expect(page).toHaveURL(/\/settings\?tab=types$/);
      await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await page.goto(`/note-types/${custom.typeId}`);
      await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
      await page.goto('/notes/new');
      await expect(page.getByLabel('노트 유형')).toBeVisible();
    }

    await goOffline(context, pageA);
    await goOffline(deviceB.context, pageB);

    const wordA = unique('A 단어');
    const meaningA = unique('A 뜻');
    const memoA = unique('A 메모');
    const wordB = unique('B 단어');
    const meaningB = unique('B 뜻');
    const memoB = unique('B 메모');

    const editOfflineBranch = async (
      page: Page,
      values: { word: string; meaning: string; memo: string },
      deckId: string,
      labels: { word: string; meaning: string; template: string },
      addTo: { field: string; face: 'front' | 'back' }
    ) => {
      await page.getByLabel('노트 유형').selectOption(custom.typeId);
      await page.getByLabel('덱').selectOption(deckId);
      await expect(page.locator('#field-word')).toBeVisible();
      await fillField(page, 'word', values.word);
      await fillField(page, 'meaning', values.meaning);
      await fillField(page, 'memo', values.memo);
      await saveNote(page);

      await expect
        .poll(async () =>
          (await localRows<NoteRow>(page, 'note')).some(
            (row) => row.notetype === custom.typeId && row.fields.word === values.word
          )
        )
        .toBe(true);
      const noteRow = (await localRows<NoteRow>(page, 'note')).find(
        (row) => row.notetype === custom.typeId && row.fields.word === values.word
      )!;

      await page.getByRole('link', { name: '노트 유형 관리', exact: true }).click();
      await expect(page).toHaveURL(/\/settings\?tab=types$/);
      await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      const typeRow = page.locator('li.type-row').filter({ hasText: typeName });
      await typeRow.getByRole('link', { name: `${typeName} 유형 편집`, exact: true }).click();
      await expect(page.getByRole('heading', { name: typeName })).toBeVisible();

      await renameField(page, '단어', labels.word);
      await renameField(page, '뜻', labels.meaning);
      await openTemplatesTab(page);
      await renameTemplate(page, labels.template);
      await paletteAddBlock(
        page,
        addTo.field === 'word' ? labels.word : labels.meaning,
        addTo.face
      );

      const previousVersion = new URL(page.url()).pathname.split('/').pop();
      await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: '새 버전으로 저장할까요?' })).toBeVisible();
      await expect(dialog).toContainText('기존 노트 1개 · v1 유지');
      await expect(dialog).toContainText('새로 만드는 노트부터');
      await dialog.getByRole('button', { name: '새 버전 저장', exact: true }).click();
      await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
      await expect
        .poll(async () => (await readCurrentType(page, custom.typeId)).versionId)
        .not.toBe(custom.versionId);
      const branch = await readCurrentType(page, custom.typeId);
      expect(branch.versionId).not.toBe(previousVersion);
      expect(branch.definition.templates[0]?.name).toBe(labels.template);

      const outbox = await localOutbox(page);
      expect(outbox.map((op) => `${op.kind}:${op.entity}`)).toEqual([
        'upsert:note',
        'upsert:note_type'
      ]);

      await page.getByRole('button', { name: '노트 유형 목록으로', exact: true }).click();
      await expect(page).toHaveURL(/\/settings\?tab=types$/);
      await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      return {
        noteId: noteRow.id,
        versionId: branch.versionId,
        typeUpdatedAt: branch.type.updated_at
      };
    };

    const branchA = await editOfflineBranch(
      pageA,
      { word: wordA, meaning: meaningA, memo: memoA },
      deckA,
      { word: '단어 A', meaning: '뜻 A', template: 'A 방향' },
      { field: 'meaning', face: 'front' }
    );
    const branchB = await editOfflineBranch(
      pageB,
      { word: wordB, meaning: meaningB, memo: memoB },
      deckB,
      { word: '단어 B', meaning: '뜻 B', template: 'B 방향' },
      { field: 'word', face: 'back' }
    );

    await pageA.locator('a[href="/"]').first().click();
    await waitForHome(pageA);
    await goOnline(context, pageA);
    await syncNowAndWait(pageA);
    await expect
      .poll(async () => (await serverNoteRow(branchA.noteId))?.versionId ?? null, {
        timeout: 20_000
      })
      .toBe(custom.versionId);
    await expect
      .poll(
        async () =>
          (await serverNoteTypeVersionRows(custom.typeId)).some(
            (row) => row.id === branchA.versionId
          ),
        { timeout: 20_000 }
      )
      .toBe(true);

    await pageB.locator('a[href="/"]').first().click();
    await waitForHome(pageB);
    await goOnline(deviceB.context, pageB);
    await syncNowAndWait(pageB);
    await expect
      .poll(async () => (await serverNoteRow(branchB.noteId))?.versionId ?? null, {
        timeout: 20_000
      })
      .toBe(custom.versionId);
    const serverVersions = await serverNoteTypeVersionRows(custom.typeId);
    expect(new Set(serverVersions.map((row) => row.id))).toEqual(
      new Set([custom.versionId, branchA.versionId, branchB.versionId])
    );
    const winner =
      branchA.typeUpdatedAt > branchB.typeUpdatedAt
        ? branchA.versionId
        : branchA.typeUpdatedAt < branchB.typeUpdatedAt
          ? branchB.versionId
          : [branchA.versionId, branchB.versionId].sort().at(-1)!;
    await expect
      .poll(async () => (await serverNoteTypeRow(custom.typeId))?.currentVersionId ?? null, {
        timeout: 20_000
      })
      .toBe(winner);

    await syncNowAndWait(pageA);
    await syncNowAndWait(pageB);

    for (const page of [pageA, pageB]) {
      await expect
        .poll(async () =>
          (await localRows<NoteTypeVersionRow>(page, 'note_type_version'))
            .filter((row) => row.type_id === custom.typeId)
            .map((row) => row.id)
            .sort()
        )
        .toEqual([custom.versionId, branchA.versionId, branchB.versionId].sort());
      const localNotes = await localRows<NoteRow>(page, 'note');
      expect(localNotes.find((row) => row.id === branchA.noteId)?.version_id).toBe(
        custom.versionId
      );
      expect(localNotes.find((row) => row.id === branchB.noteId)?.version_id).toBe(
        custom.versionId
      );

      await page.goto(`/study/${deckA}`);
      const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
      await expect(cardArea).toContainText(wordA);
      await expect(cardArea).not.toContainText(meaningA);
      await page.getByRole('button', { name: '정답 보기', exact: true }).click();
      await expect(cardArea).toContainText(meaningA);
      await expect(cardArea).toContainText(memoA);

      await page.goto(`/study/${deckB}`);
      await expect(cardArea).toContainText(wordB);
      await expect(cardArea).not.toContainText(meaningB);
      await page.getByRole('button', { name: '정답 보기', exact: true }).click();
      await expect(cardArea).toContainText(meaningB);
      await expect(cardArea).toContainText(memoB);
      // 블록 카드는 정답 공개 뒤에도 앞면을 구분선 위에 유지한다(docs/H P03).
      await expect(cardArea).toContainText(wordB);
    }
  } finally {
    await deviceB.context.close();
  }
});

test('P09 15 regression: note type version and note in the same push batch are both applied', async ({
  context
}) => {
  test.setTimeout(90_000);
  const typeName = unique('P09 15 Batch Type');
  const definition: NoteTypeDefinition = {
    fields: [
      { id: 'word', name: '단어', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true }
    ],
    sort_field_id: 'word',
    templates: [
      {
        id: 't-main',
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: 'word', style: 'body' }],
        back: [{ field_id: 'meaning', style: 'body' }]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({ name: typeName, definition });
  const deckName = unique('P09 15 Batch Deck');
  const deckId = await seedDeck({ name: deckName });

  const page = await openWithSession(context, { name: 'P09 15 batch device', path: '/notes/new' });
  await expect(page.getByLabel('노트 유형')).toBeVisible();
  await page.goto('/note-types');
  await expect(page).toHaveURL(/\/settings\?tab=types$/);
  await expect(page.getByRole('tab', { name: /노트 유형/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await page.goto(`/note-types/${custom.typeId}`);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  await page.goto('/notes/new');
  await expect(page.getByLabel('노트 유형')).toBeVisible();

  await goOffline(context, page);

  await page.getByRole('link', { name: '노트 유형 관리', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=types$/);
  const typeRow = page.locator('li.type-row').filter({ hasText: typeName });
  await typeRow.getByRole('link', { name: `${typeName} 유형 편집`, exact: true }).click();
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  await renameField(page, '단어', '표제어');
  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
  await expect
    .poll(async () => (await readCurrentType(page, custom.typeId)).versionId)
    .not.toBe(custom.versionId);
  const newVersion = await readCurrentType(page, custom.typeId);

  await page.getByRole('button', { name: '노트 유형 목록으로', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?tab=types$/);
  await page.locator('a[href="/notes/new"]:visible').first().click();
  await expect(page).toHaveURL(/\/notes\/new$/);
  const noteTypeSelect = page.getByRole('combobox', { name: '노트 유형', exact: true });
  await expect(noteTypeSelect).toBeVisible();
  await noteTypeSelect.selectOption(custom.typeId);
  await page.getByLabel('덱').selectOption(deckId);
  const word = unique('배치 단어');
  const meaning = unique('배치 뜻');
  await fillField(page, 'word', word);
  await fillField(page, 'meaning', meaning);
  await saveNote(page);

  await expect
    .poll(async () =>
      (await localRows<NoteRow>(page, 'note')).some(
        (row) => row.notetype === custom.typeId && row.fields.word === word
      )
    )
    .toBe(true);
  const note = (await localRows<NoteRow>(page, 'note')).find(
    (row) => row.notetype === custom.typeId && row.fields.word === word
  )!;
  expect(note.version_id).toBe(newVersion.versionId);
  const localCard = (await localRows<CardRow>(page, 'card')).find(
    (row) => row.note_id === note.id && row.deleted_at === null
  );
  expect(localCard).toBeDefined();
  expect((await localOutbox(page)).map((op) => `${op.kind}:${op.entity}`)).toEqual([
    'upsert:note_type',
    'upsert:note'
  ]);

  await goOnline(context, page);
  await syncNowAndWait(page);
  await expect.poll(async () => (await localOutbox(page)).length, { timeout: 10_000 }).toBe(0);

  await expect
    .poll(async () => (await serverNoteRow(note.id))?.versionId ?? null, { timeout: 8_000 })
    .toBe(newVersion.versionId);
  const serverNote = await serverNoteRow(note.id);
  expect(serverNote?.fields.word).toBe(word);
  expect(serverNote?.fields.meaning).toBe(meaning);
  const serverCards = (await serverCardRows(note.id)).filter((row) => row.deletedAt === null);
  expect(serverCards.map((row) => row.id)).toContain(localCard!.id);
});

test('P09 17: HTML/CSS starter code, two-column layout, sanitization, fixed overlay and dark mode', async ({
  context
}) => {
  test.setTimeout(120_000);
  await context.addInitScript(() => {
    (window as unknown as { __p09ScriptRan?: boolean }).__p09ScriptRan = false;
  });

  const typeName = unique('P09 17 Type');
  const definition: NoteTypeDefinition = {
    fields: [
      { id: 'word', name: '단어', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true }
    ],
    sort_field_id: 'word',
    templates: [
      {
        id: 't-html',
        name: '기본',
        mode: 'blocks',
        front: [{ field_id: 'word', style: 'title' }],
        back: [{ field_id: 'meaning', style: 'body' }]
      }
    ],
    css: ''
  };
  const custom = await seedCustomType({ name: typeName, definition });
  const deckName = unique('P09 17 Deck');
  const deckId = await seedDeck({ name: deckName });

  const page = await openWithSession(context, { name: 'P09 17 device' });
  await waitForHome(page);
  await waitForDeck(page, deckName);
  await page.goto(`/note-types/${custom.typeId}`);
  await expect(page.getByRole('heading', { name: typeName })).toBeVisible();
  await openTemplatesTab(page);

  await page
    .getByRole('group', { name: '템플릿 방식' })
    .getByRole('button', {
      name: 'HTML/CSS',
      exact: true
    })
    .click();
  await expect(page.getByRole('tab', { name: '앞면 HTML' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '앞면 HTML' })).toHaveValue(
    '<div class="block block-title">{{단어}}</div>'
  );
  await page.getByRole('tab', { name: '뒷면 HTML' }).click();
  await expect(page.getByRole('textbox', { name: '뒷면 HTML' })).toHaveValue(
    '<div class="block block-body">{{뜻}}</div>'
  );
  await page.getByRole('tab', { name: 'CSS' }).click();
  await expect(page.getByRole('textbox', { name: '유형 CSS' })).toHaveValue(/\.card/);
  await expect(page.getByRole('textbox', { name: '유형 CSS' })).toHaveValue(/--dims-font/);

  const word = unique('HTML 단어');
  const meaning = unique('HTML 뜻');
  const frontHtml = [
    '<div class="cols"><div class="word">{{단어}}</div><div class="meaning">{{뜻}}</div></div>',
    '<div class="evil">overlay</div>',
    '<script>window.__p09ScriptRan = true</script>',
    '<img src="https://evil.test/x.png" onerror="window.__p09ScriptRan = true">'
  ].join('\n');
  const backHtml = '<div class="cols"><div>{{뜻}}</div><div>{{단어}}</div></div>';
  const css = [
    '.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }',
    '.evil { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 9999; }'
  ].join('\n');

  await page.getByRole('tab', { name: '앞면 HTML' }).click();
  await page.getByRole('textbox', { name: '앞면 HTML' }).fill(frontHtml);
  await page.getByRole('tab', { name: '뒷면 HTML' }).click();
  await page.getByRole('textbox', { name: '뒷면 HTML' }).fill(backHtml);
  await page.getByRole('tab', { name: 'CSS' }).click();
  await page.getByRole('textbox', { name: '유형 CSS' }).fill(css);
  await expect(page.getByRole('region', { name: '오류와 경고' })).toContainText('경고', {
    timeout: 10_000
  });

  // 미리보기는 활성 탭의 면을 보여 주므로, 오버레이가 있는 앞면 탭을 선택해 둔다.
  await page.getByRole('tab', { name: '앞면 HTML' }).click();
  const previewToggle = page
    .getByRole('group', { name: '편집/미리보기 전환' })
    .getByRole('button', { name: '미리보기', exact: true });
  if (await previewToggle.isVisible()) await previewToggle.click();
  await expect(page.locator(PREVIEW_CARD_SELECTOR).first()).toBeVisible();
  // Preview rendering is debounced separately from analysis, so wait for the
  // new two-column HTML to be rendered instead of reading the starter preview.
  await expect
    .poll(async () => (await readShadowCard(page, PREVIEW_CARD_SELECTOR))?.gridTracks ?? 0, {
      timeout: 10_000
    })
    .toBe(2);
  await expect
    .poll(async () => (await readShadowCard(page, PREVIEW_CARD_SELECTOR))?.text ?? '')
    .toContain('단어 예시');
  const previewInfo = (await readShadowCard(page, PREVIEW_CARD_SELECTOR))!;
  expect(previewInfo.display).toBe('grid');
  expect(previewInfo.gridTracks).toBe(2);
  expect(previewInfo.hasScript).toBe(false);
  expect(previewInfo.hasOnError).toBe(false);
  expect(previewInfo.hostContain).toContain('layout');
  expect(previewInfo.hostContain).toContain('paint');
  expect(previewInfo.hostOverflow).toBe('hidden');
  expect(previewInfo.overlay?.position).toBe('fixed');
  expect(previewInfo.children).toHaveLength(2);
  expect(previewInfo.children[0]!.left).toBeLessThan(previewInfo.children[1]!.left);
  expect(Math.abs(previewInfo.children[0]!.top - previewInfo.children[1]!.top)).toBeLessThan(4);
  expect(await page.evaluate(() => (window as { __p09ScriptRan?: boolean }).__p09ScriptRan)).toBe(
    false
  );

  await page.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  await expect(page.getByText('새 버전을 저장했습니다.', { exact: false })).toBeVisible();
  await expect
    .poll(async () => (await readCurrentType(page, custom.typeId)).versionId)
    .not.toBe(custom.versionId);
  const htmlVersion = await readCurrentType(page, custom.typeId);
  const storedTemplate = htmlVersion.definition.templates.find(
    (template) => template.id === 't-html'
  )!;
  expect(storedTemplate.mode).toBe('html');
  if (storedTemplate.mode === 'html') {
    expect(storedTemplate.front_html).toContain('{{f:word}}');
    expect(storedTemplate.back_html).toContain('{{f:meaning}}');
  }
  expect(htmlVersion.definition.css).toContain('.cols');
  expect(htmlVersion.definition.css).toContain('position: fixed');

  await syncFromHome(page);
  await expect
    .poll(
      async () =>
        (await serverNoteTypeVersionRows(custom.typeId)).some(
          (row) => row.id === htmlVersion.versionId
        ),
      { timeout: 20_000 }
    )
    .toBe(true);

  await page.goto('/notes/new');
  await expect(page.getByLabel('노트 유형')).toBeVisible();
  await page.getByLabel('노트 유형').selectOption(custom.typeId);
  await page.getByLabel('덱').selectOption(deckId);
  await expect(page.locator('#field-word')).toBeVisible();
  await fillField(page, 'word', word);
  await fillField(page, 'meaning', meaning);
  await saveNote(page);

  await page.goto(`/study/${deckId}`);
  const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
  await expect(cardArea).toBeVisible();
  await expect
    .poll(async () => (await readShadowCard(page, STUDY_CARD_SELECTOR))?.text ?? '', {
      timeout: 15_000
    })
    .toContain(word);
  const studyInfo = (await readShadowCard(page, STUDY_CARD_SELECTOR))!;
  expect(studyInfo.text).toContain(meaning);
  expect(studyInfo.display).toBe(previewInfo.display);
  expect(studyInfo.gap).toBe(previewInfo.gap);
  expect(studyInfo.gridTracks).toBe(2);
  expect(studyInfo.hasScript).toBe(false);
  expect(studyInfo.hasOnError).toBe(false);
  expect(studyInfo.hostContain).toContain('layout');
  expect(studyInfo.hostContain).toContain('paint');
  expect(studyInfo.hostOverflow).toBe('hidden');
  expect(studyInfo.overlay?.position).toBe('fixed');
  expect(studyInfo.children[0]!.text).toBe(word);
  expect(studyInfo.children[1]!.text).toBe(meaning);
  expect(studyInfo.children[0]!.left).toBeLessThan(studyInfo.children[1]!.left);
  expect(Math.abs(studyInfo.children[0]!.top - studyInfo.children[1]!.top)).toBeLessThan(4);
  expect(await page.evaluate(() => (window as { __p09ScriptRan?: boolean }).__p09ScriptRan)).toBe(
    false
  );
  expect(
    await isElementAtCenter(page.getByRole('button', { name: '정답 보기', exact: true }))
  ).toBe(true);

  await page.getByRole('button', { name: '정답 보기', exact: true }).click();
  await expect
    .poll(async () => (await readShadowCard(page, STUDY_CARD_SELECTOR))?.text ?? '')
    .toContain(meaning);
  const backInfo = (await readShadowCard(page, STUDY_CARD_SELECTOR))!;
  expect(backInfo.display).toBe('grid');
  expect(backInfo.gridTracks).toBe(2);
  expect(backInfo.hasScript).toBe(false);
  expect(await isElementAtCenter(page.getByRole('button', { name: /^쉬움/ }))).toBe(true);

  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('radio', { name: '어둡게' }).check();
  await expect
    .poll(async () => await page.evaluate(() => document.documentElement.dataset.theme ?? ''))
    .toBe('dark');
  await expect
    .poll(
      async () =>
        (await localRows<{ id: string; theme: string }>(page, 'settings')).find(
          (row) => row.id === 'singleton'
        )?.theme ?? ''
    )
    .toBe('dark');

  await page.goto(`/study/${deckId}`);
  await expect(cardArea).toBeVisible();
  await expect
    .poll(async () => (await readShadowCard(page, STUDY_CARD_SELECTOR))?.text ?? '', {
      timeout: 15_000
    })
    .toContain(word);
  await expect
    .poll(async () => await page.evaluate(() => document.documentElement.dataset.theme ?? ''))
    .toBe('dark');
  await expect
    .poll(async () => (await readShadowCard(page, STUDY_CARD_SELECTOR))?.color ?? '')
    .toBe('rgb(244, 244, 245)');
  const darkInfo = (await readShadowCard(page, STUDY_CARD_SELECTOR))!;
  expect(darkInfo.color).toBe('rgb(244, 244, 245)');
  expect(darkInfo.color).not.toBe(studyInfo.color);
  expect(darkInfo.display).toBe('grid');
  expect(darkInfo.gridTracks).toBe(2);
  expect(darkInfo.hasScript).toBe(false);
  expect(await page.evaluate(() => (window as { __p09ScriptRan?: boolean }).__p09ScriptRan)).toBe(
    false
  );
  expect(
    await isElementAtCenter(page.getByRole('button', { name: '정답 보기', exact: true }))
  ).toBe(true);

  // Restore the shared server's theme so later scenarios keep their default.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('radio', { name: '시스템' }).check();
  await expect
    .poll(
      async () =>
        (await localRows<{ id: string; theme: string }>(page, 'settings')).find(
          (row) => row.id === 'singleton'
        )?.theme ?? ''
    )
    .toBe('system');
  await syncFromHome(page);
});

interface ShadowCardInfo {
  text: string;
  display: string | null;
  gridTracks: number;
  gap: string | null;
  color: string | null;
  children: Array<{ text: string; left: number; top: number }>;
  hasScript: boolean;
  hasOnError: boolean;
  hostContain: string;
  hostOverflow: string;
  overlay: { position: string } | null;
}

async function readShadowCard(page: Page, selector: string): Promise<ShadowCardInfo | null> {
  return page.evaluate((hostSelector) => {
    const host = document.querySelector<HTMLElement>(hostSelector);
    const root = host?.shadowRoot;
    if (!root) return null;
    const hostStyle = getComputedStyle(host);
    const cols = root.querySelector<HTMLElement>('.cols');
    const overlay = root.querySelector<HTMLElement>('.evil');
    const children = cols
      ? Array.from(cols.children)
          .slice(0, 2)
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return {
              text: (element.textContent ?? '').trim(),
              left: rect.left,
              top: rect.top
            };
          })
      : [];
    const tracks = cols
      ? getComputedStyle(cols)
          .gridTemplateColumns.trim()
          .split(/\s+/)
          .filter((value) => value.length > 0).length
      : 0;
    return {
      text: root.textContent ?? '',
      display: cols ? getComputedStyle(cols).display : null,
      gridTracks: tracks,
      gap: cols ? getComputedStyle(cols).gap : null,
      color: cols ? getComputedStyle(cols).color : null,
      children,
      hasScript: root.querySelector('script') !== null,
      hasOnError: root.innerHTML.includes('onerror'),
      hostContain: hostStyle.contain,
      hostOverflow: hostStyle.overflow,
      overlay: overlay ? { position: getComputedStyle(overlay).position } : null
    };
  }, selector);
}

async function isElementAtCenter(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return top === element || (top !== null && element.contains(top));
  });
}
