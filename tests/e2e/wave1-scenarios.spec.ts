import { expect, test } from '@playwright/test';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  chooseNoteType,
  fillField,
  localRows,
  login,
  openWithSession,
  prepareLogin,
  rateCurrent,
  saveNote,
  seedCustomType,
  selectWithKeyboard,
  seedDeck,
  seedNote,
  serverCounts,
  serverNoteCount,
  statusText,
  syncNow,
  tabTo,
  tabToHref,
  TEST_PASSWORD,
  unique,
  undoLast,
  waitForDeck,
  waitForHome,
  waitForNoteSaveReady,
  waitForSynced
} from './helpers';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=',
  'base64'
);

function statusButton(page: import('@playwright/test').Page) {
  return page.locator('button.status').first();
}

async function setMoreMenuWithKeyboard(
  page: import('@playwright/test').Page,
  open: boolean
): Promise<void> {
  await tabTo(page, /더보기/);
  const details = page.locator('details.more');
  const isOpen = await details.evaluate((element) => (element as HTMLDetailsElement).open);
  if (isOpen !== open) await page.keyboard.press('Enter');
  await expect
    .poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open))
    .toBe(open);
}

test('scenario 1: login, create a deck and note, study one cycle with all ratings', async ({
  page
}) => {
  const deckName = unique('S1 Deck');
  const groupName = unique('S1 Group');

  await login(page);
  await waitForHome(page);

  await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
  await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
  await page.getByLabel('그룹 선택').fill(groupName);
  await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
  await waitForDeck(page, deckName);

  await page.locator('a[href="/notes/new"]').first().click();
  await expect(page.getByLabel('노트 유형')).toBeVisible();
  await chooseNoteType(page, 'basic');
  await page.getByLabel('덱').selectOption({ label: `${groupName} / ${deckName}` });
  await fillField(page, 'front', 'cycle-front');
  await fillField(page, 'back', 'cycle-back');
  await saveNote(page);

  await page.getByRole('link', { name: '홈', exact: true }).click();
  await waitForDeck(page, deckName);
  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(/\/study\//);

  for (const rating of ['다시', '어려움', '좋음'] as const) {
    await rateCurrent(page, rating);
    await undoLast(page);
    await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible();
  }

  await rateCurrent(page, '쉬움');
  await expect(page.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();
});

test('scenario 2: four built-in note types render in study, including typed diff', async ({
  context
}) => {
  const deckName = unique('S2 Deck');
  const deckId = await seedDeck({ name: deckName });
  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);

  await page.goto('/notes/new');
  await page.getByLabel('덱').selectOption(deckId);
  await chooseNoteType(page, 'basic');
  await fillField(page, 'front', 'basic-front');
  await fillField(page, 'back', 'basic-back');
  await saveNote(page);

  await chooseNoteType(page, 'reversed');
  await fillField(page, 'front', 'rev-front');
  await saveNote(page);

  await chooseNoteType(page, 'reversed');
  await fillField(page, 'back', 'rev-back');
  await saveNote(page);

  await chooseNoteType(page, 'cloze');
  await fillField(page, 'text', 'cloze {{c1::cloze-answer}}');
  await saveNote(page);

  await chooseNoteType(page, 'type');
  await fillField(page, 'front', 'type-front');
  await fillField(page, 'answer', 'answer-text');
  await saveNote(page);

  await page.goto('/');
  await waitForDeck(page, deckName);
  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(new RegExp(`/study/${deckId}`));

  const expected = [
    { front: 'basic-front', back: 'basic-back' },
    { front: 'rev-front', back: '' },
    { front: 'rev-back', back: '' },
    { front: null, back: 'cloze-answer' },
    { front: 'type-front', back: 'answer-text' }
  ];
  const cloze = expected[3];
  const seen = new Set<string>();
  const cardArea = page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });

  for (let step = 0; step < 15; step += 1) {
    if ((await page.getByRole('heading', { name: '오늘 학습 끝' }).count()) > 0) break;
    if (seen.size === expected.length) break;
    await expect(cardArea).toBeVisible();

    const cardText = await cardArea.innerText();
    const chosen =
      expected.find((item) => item.front !== null && cardText.includes(item.front)) ?? cloze;
    if (chosen.front !== null) seen.add(chosen.front);
    else seen.add('cloze');

    const typedInput = page.getByLabel('답 입력');
    if ((await typedInput.count()) > 0) {
      await typedInput.fill('wrong-answer');
      await typedInput.press('Enter');
      await expect(page.locator('.typeBad, .typeMissed').first()).toBeVisible();
      await expect(cardArea).toContainText(chosen.back);
      await rateCurrent(page);
      continue;
    }

    await page.getByRole('button', { name: '정답 보기', exact: true }).click();
    if (chosen.back.length > 0) {
      await expect(cardArea).toContainText(chosen.back);
    }
    await rateCurrent(page);
  }

  expect([...seen].sort()).toEqual(
    ['basic-front', 'cloze', 'rev-back', 'rev-front', 'type-front'].sort()
  );
});

test('scenario 6: leech filter, edit and unsuspend', async ({ context }, testInfo) => {
  const deckName = unique('S6 Deck');
  const sortText = unique('leech-note');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: sortText, back: 'leech-back' },
    tags: ['leech'],
    cardOverrides: { suspended: true, lapses: 8 }
  });

  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '필터', exact: true }).click();
  const leechOnly = page.getByRole('checkbox', { name: '거머리만' });
  await leechOnly.check();
  const row = page
    .locator(isPhone ? 'ul.card-list li.note-card' : 'tbody tr')
    .filter({ hasText: sortText });
  await expect(row).toBeVisible();
  await expect(row.getByText('보류', { exact: true })).toBeVisible();

  await page.getByRole('checkbox', { name: `${sortText} 선택` }).check();
  await page.getByRole('button', { name: '더보기 작업', exact: true }).click();
  await page.getByRole('button', { name: '편집', exact: true }).click();
  const editorHeading = page.getByRole('heading', { name: '노트 편집' });
  const editorPanel = page.getByRole('complementary', { name: '노트 편집' });
  await expect(editorPanel.or(editorHeading).first()).toBeVisible();
  if ((await editorPanel.count()) > 0) {
    await page.getByRole('button', { name: '편집 닫기' }).click();
  } else {
    await page.goBack();
    await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '필터', exact: true }).click();
    await page.getByRole('checkbox', { name: '거머리만' }).check();
  }

  await page.getByRole('checkbox', { name: `${sortText} 선택` }).check();
  await page.getByRole('button', { name: '더보기 작업', exact: true }).click();
  await page.getByRole('button', { name: '보류 해제', exact: true }).click();
  await expect(row.getByText('보류', { exact: true })).toHaveCount(0);
});

test('scenario 8: offline study and image attach, then sync pending zero', async ({ context }) => {
  const deckName = unique('S8 Deck');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: 'offline-front', back: 'offline-back' }
  });

  const definition: NoteTypeDefinition = {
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
  const custom = await seedCustomType({ name: unique('Image type'), definition });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);

  // Load the study and editor route chunks before blocking the network; the
  // service worker shell cache is M6, not part of this scenario.
  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(/\/study\//);
  await page.getByRole('button', { name: '나가기' }).click();
  await waitForHome(page);
  await page.locator('a[href="/notes/new"]').first().click();
  await expect(page).toHaveURL(/\/notes\/new$/);
  await page.getByRole('link', { name: '홈', exact: true }).first().click();
  await waitForHome(page);

  await context.setOffline(true);
  await expect.poll(async () => await statusText(page)).toContain('오프라인');

  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(/\/study\//);
  await rateCurrent(page, '좋음');

  await page.getByRole('button', { name: '나가기' }).click();
  await page.locator('a[href="/notes/new"]').first().click();
  await expect(page).toHaveURL(/\/notes\/new$/);

  await page.getByLabel('노트 유형').selectOption(custom.typeId);
  await page.getByLabel('덱').selectOption(deckId);
  await fillField(page, 'front', 'offline-image-note');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: ONE_PIXEL_PNG
  });
  await expect(page.locator('#field-image')).toHaveValue(/\/media\/[0-9a-f]{64}/);
  await saveNote(page);

  await context.setOffline(false);
  await expect.poll(async () => await statusText(page)).not.toContain('오프라인');
  await syncNow(page);

  await expect
    .poll(async () => (await serverCounts()).media, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(1);
  await expect.poll(async () => serverNoteCount(custom.typeId), { timeout: 20_000 }).toBe(1);
  await waitForSynced(page);
});

test('scenario 11: cookie removal shows auth_required without navigation, then login clears pending', async ({
  context
}) => {
  const deckName = unique('S11 Deck');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: 'auth-front', back: 'auth-back' }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await page.getByRole('link', { name: deckName }).press('Enter');
  await expect(page).toHaveURL(/\/study\//);
  await rateCurrent(page, '좋음');
  // The study header keeps sync status on desktop; on phones it is on the home header.
  if (test.info().project.name.includes('phone')) {
    await page.getByRole('button', { name: '나가기' }).click();
    await waitForHome(page);
  }
  const currentUrl = page.url();

  await context.clearCookies();
  await statusButton(page).click();
  await expect
    .poll(async () => statusText(page), { timeout: 20_000 })
    .toContain('다시 로그인 필요');
  expect(page.url()).toBe(currentUrl);

  await statusButton(page).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page);
  await waitForHome(page);
  await statusButton(page).click();

  await expect
    .poll(async () => (await serverCounts()).reviews, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(1);
  await waitForSynced(page);
});

test('scenario 12: a review in one tab lowers the other tab count without reload', async ({
  context
}) => {
  const deckName = unique('S12 Deck');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: 'tab-one', back: 'tab-one-back' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: 'tab-two', back: 'tab-two-back' }
  });

  const first = await openWithSession(context);
  await waitForHome(first);
  await waitForDeck(first, deckName);

  const second = await context.newPage();
  await second.goto('/');
  await waitForHome(second);
  await waitForDeck(second, deckName);

  const row = second.locator('tr.deck-row').filter({ hasText: deckName });
  const initial = Number((await row.locator('.count.new').innerText()).replace(/\D/g, ''));
  expect(initial).toBeGreaterThan(0);

  await first.getByRole('link', { name: deckName }).press('Enter');
  await expect(first).toHaveURL(/\/study\//);
  await rateCurrent(first, '좋음');

  await expect
    .poll(async () => Number((await row.locator('.count.new').innerText()).replace(/\D/g, '')), {
      timeout: 15_000
    })
    .toBeLessThan(initial);
  expect(second.url()).toContain('/');
});

test('scenario 10: the scenario 1 flow works with keyboard only', async ({ page }) => {
  const deckName = unique('S10 Deck');
  const groupName = unique('S10 Group');

  await prepareLogin(page);
  await tabTo(page, /field-|password/);
  await page.keyboard.type(TEST_PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
  await waitForHome(page);

  await tabTo(page, /덱 만들기/);
  await page.keyboard.press('Enter');
  await tabTo(page, /이름/, { shift: true });
  await page.keyboard.type(deckName);
  await page.keyboard.press('Tab');
  await page.keyboard.type(groupName);
  await tabTo(page, /덱 만들기/);
  await page.keyboard.press('Enter');
  await waitForDeck(page, deckName);

  await tabToHref(page, '/notes/new', { max: 400 });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/notes\/new$/);
  await selectWithKeyboard(page, /덱/, `${groupName} / ${deckName}`);
  await tabTo(page, /field-front/);
  await page.keyboard.type('keyboard-front');
  await page.keyboard.press('Tab');
  await page.keyboard.type('keyboard-back');
  await expect(page.locator('#field-back')).toHaveValue('keyboard-back');
  await waitForNoteSaveReady(page);
  await tabTo(page, /저장/, { shift: true });
  await page.keyboard.press('Enter');
  await expect(page.getByText('저장했습니다', { exact: false })).toBeVisible();

  await tabToHref(page, '/');
  await page.keyboard.press('Enter');
  await waitForDeck(page, deckName);
  await tabTo(page, new RegExp(deckName));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/study\//);

  for (const rating of ['다시', '어려움', '좋음'] as const) {
    await tabTo(page, /정답 보기/);
    await page.keyboard.press('Enter');
    const ratingButton = page.getByRole('button', { name: new RegExp(`^${rating}`) });
    await expect(ratingButton).toBeEnabled({ timeout: 10_000 });
    await tabTo(page, new RegExp(`^${rating}`));
    const reviewsBefore = (await localRows<{ id: string }>(page, 'review_log')).length;
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await localRows<{ id: string }>(page, 'review_log')).length, {
        timeout: 10_000
      })
      .toBe(reviewsBefore + 1);
    await expect(ratingButton).toHaveCount(0, { timeout: 10_000 });
    await setMoreMenuWithKeyboard(page, true);
    await tabTo(page, /되돌리기/);
    const undosBefore = (await localRows<{ id: string }>(page, 'review_undo')).length;
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await localRows<{ id: string }>(page, 'review_undo')).length, {
        timeout: 10_000
      })
      .toBe(undosBefore + 1);
    await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeVisible({
      timeout: 10_000
    });
    await setMoreMenuWithKeyboard(page, false);
  }

  await tabTo(page, /정답 보기/);
  await expect(page.getByRole('button', { name: '정답 보기', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^쉬움/ })).toBeEnabled({ timeout: 10_000 });
  await tabTo(page, /^쉬움/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();
});
