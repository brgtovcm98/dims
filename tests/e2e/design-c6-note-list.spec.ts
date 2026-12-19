import { expect, test, type Locator } from '@playwright/test';
import type { NoteRow } from '../../src/lib/client/db/tables.js';
import {
  expectNoHorizontalOverflow,
  localRows,
  openWithSession,
  revealNoteRow,
  seedDeck,
  seedNote,
  unique
} from './helpers';

test('C6 note list: one-line filter bar opens the remaining filters and uses cards on phone', async ({
  context
}, testInfo) => {
  const deckId = await seedDeck({ name: unique('C6 Filter Deck') });
  const front = unique('C6 filter note');
  const proposal = unique('C6 filter proposal');
  const isPhone = testInfo.project.name.includes('phone');
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'filter back' },
    tags: ['c6-filter']
  });
  if (!isPhone) {
    await seedNote({
      deckId,
      notetype: 'basic',
      fields: { front: proposal, back: 'proposal back' },
      status: 'draft',
      tags: ['c6-filter']
    });
  }

  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  if (isPhone) {
    await expect(page.locator('table')).toHaveCount(0);
  } else {
    await expect(page.locator('ul.card-list')).toHaveCount(0);
  }
  await expect(await revealNoteRow(page, front)).toBeVisible();

  const tagFilter = page.getByRole('combobox', { name: '태그' });
  await tagFilter.click();
  const tags = page.getByRole('listbox', { name: '태그' });
  await tags.getByRole('option', { name: 'c6-filter', exact: true }).click();
  await expect(tags).toBeHidden();
  await expect(tagFilter).toHaveAccessibleDescription('c6-filter');

  await page.getByRole('button', { name: /^필터/ }).click();
  const panel = page.getByRole('region', { name: '상세 필터' });
  await expect(panel).toBeVisible();
  for (const label of ['노트 상태', '카드 상태', '보류']) {
    await expect(panel.getByLabel(label)).toBeVisible();
  }
  await expect(panel.getByRole('checkbox', { name: '거머리만' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '필터 초기화' })).toBeVisible();
  await expect(page.getByText(/^\d+ \/ \d+개$/)).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const filterButton = page.getByRole('button', { name: '필터', exact: true });
  if (!isPhone) {
    await page.getByRole('button', { name: 'AI 검토' }).click();
    await expect(panel).toBeHidden();
    await filterButton.click();
  }

  const matchingRow = isPhone
    ? page.locator('li.note-card').filter({ hasText: front })
    : page.getByRole('button', { name: `${proposal} 앞뒤 미리보기` });
  await expect(matchingRow).toBeVisible();

  const cardState = panel.getByRole('combobox', { name: '카드 상태' });
  const options = page.getByRole('listbox', { name: '카드 상태' });
  await cardState.click();
  await expect(options).toBeVisible();
  await page.getByRole('heading', { name: '노트', exact: true }).click();
  await expect(options).toBeHidden();
  await expect(panel).toBeHidden();
  await expect(filterButton).toHaveAttribute('aria-expanded', 'false');

  await filterButton.click();
  await cardState.press('ArrowDown');
  await cardState.press('End');
  await cardState.press('Enter');
  await expect(options).toBeHidden();
  await expect(cardState).toHaveText('재학습');
  await expect(cardState).toBeFocused();
  await expect(matchingRow).toBeHidden();

  await cardState.press('Space');
  await expect(options.getByRole('option', { name: '재학습', selected: true })).toBeVisible();
  await options.getByRole('option', { name: '신규' }).click();
  await expect(cardState).toHaveText('신규');
  await expect(panel).toBeVisible();
  await expect(matchingRow).toBeVisible();

  await cardState.press('ArrowDown');
  await cardState.press('Home');
  await cardState.press('Escape');
  await expect(options).toBeHidden();
  await expect(cardState).toHaveText('신규');
  await expect(panel).toBeVisible();
  await cardState.press('Escape');
  await expect(panel).toBeHidden();
  await expect(filterButton).toBeFocused();
});

test('C6 bulk bar: suspends and moves one selected note through the D08 dialog', async ({
  context
}, testInfo) => {
  const sourceDeckId = await seedDeck({ name: unique('C6 Source Deck') });
  const targetDeckId = await seedDeck({ name: unique('C6 Target Deck') });
  const front = unique('C6 bulk note');
  const { noteId } = await seedNote({
    deckId: sourceDeckId,
    notetype: 'basic',
    fields: { front, back: 'bulk back' }
  });

  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await revealNoteRow(page, front);
  const checkbox = page.getByRole('checkbox', { name: `${front} 선택` });
  await expect(checkbox).toBeVisible({ timeout: 20_000 });
  await checkbox.check();

  const bulk = page.getByRole('region', { name: '선택한 노트 작업' });
  await expect(bulk).toBeVisible();
  await expect(bulk).toContainText('1개 선택됨');
  await bulk.getByRole('button', { name: '보류', exact: true }).click();
  await expect
    .poll(async () => {
      const cards = await localRows<{ note_id: string; suspended: number }>(page, 'card');
      return cards.find((card) => card.note_id === noteId)?.suspended;
    })
    .toBe(1);
  await expect(bulk).toBeHidden();
  await expect(page.getByText('카드를 보류했습니다')).toBeVisible();

  await checkbox.check();
  await expect(bulk).toBeVisible();
  await bulk.getByRole('button', { name: '덱 이동', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '일괄 덱 이동 · 태그 편집' })).toBeVisible();
  await expect(dialog).toContainText('선택된 노트 1건');
  await dialog.getByLabel('대상 덱').selectOption(targetDeckId);
  await dialog.getByRole('button', { name: '1개 노트에 적용', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => {
      const notes = await localRows<NoteRow>(page, 'note');
      return notes.find((note) => note.id === noteId)?.deck_id;
    })
    .toBe(targetDeckId);
  await expect(page.getByText('덱을 옮겼습니다')).toBeVisible();

  const row = await revealNoteRow(page, front);
  await expect(row).toBeVisible();
  if (!testInfo.project.name.includes('phone')) {
    await expect(row).toContainText('보류');
  }
  await expectNoHorizontalOverflow(page);
});

test('C6 unsaved edits ask before replacing the panel row or navigating away', async ({
  context
}, testInfo) => {
  const deckId = await seedDeck({ name: unique('C6 Guard Deck') });
  const frontA = unique('C6 guard A');
  const frontB = unique('C6 guard B');
  const { noteId: noteA } = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: frontA, back: 'guard back A' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: frontB, back: 'guard back B' }
  });

  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const rowA = await revealNoteRow(page, frontA);
  await expect(rowA).toBeVisible();
  await rowA.getByRole('link', { name: frontA, exact: true }).click();
  const edited = unique('C6 unsaved edit');

  if (isPhone) {
    await expect(page).toHaveURL(new RegExp(`/notes/${noteA}$`));
    await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await page.locator('#field-front').fill(edited);
    const homeLink = page.locator('nav[aria-label="주요 메뉴"] a[href="/"]');
    await homeLink.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: '저장하지 않은 변경' })).toBeVisible();
    await dialog.getByRole('button', { name: '취소', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/notes/${noteA}$`));
    await expect(page.locator('#field-front')).toHaveValue(edited);
    await homeLink.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '나가기', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    return;
  }

  const panel = page.getByRole('complementary', { name: '노트 편집' });
  await expect(panel).toBeVisible();
  const panelField = panel.locator('#field-front');
  await expect(panelField).toHaveValue(frontA);
  await panelField.fill(edited);
  const rowB = await revealNoteRow(page, frontB);
  await rowB.getByRole('link', { name: frontB, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: '저장하지 않은 변경' })).toBeVisible();
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(panelField).toHaveValue(edited);

  await rowB.getByRole('link', { name: frontB, exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '나가기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.locator('#field-front')).toHaveValue(frontB);
});

test('C6 detail panel saves edits on desktop and phone opens the full-screen editor', async ({
  context
}, testInfo) => {
  const deckId = await seedDeck({ name: unique('C6 Panel Deck') });
  const front = unique('C6 panel note');
  const updated = `${front} edited`;
  const { noteId } = await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'panel back' },
    tags: ['c6-panel']
  });

  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  const item = await revealNoteRow(page, front);
  await expect(item).toBeVisible();
  await item.getByRole('link', { name: front, exact: true }).click();

  if (isPhone) {
    await expect(page).toHaveURL(new RegExp(`/notes/${noteId}$`));
    await expect(page.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible({
      timeout: 20_000
    });
    await expect(page.locator('#field-front')).toHaveValue(front);
    await page.locator('#field-front').fill(updated);
    await page.getByRole('button', { name: '저장', exact: true }).click();
  } else {
    const panel = page.getByRole('complementary', { name: '노트 편집' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: '노트 편집', exact: true })).toBeVisible();
    await expect(panel.getByRole('tab', { name: '편집', exact: true })).toBeVisible();
    await expect(panel.getByRole('tab', { name: '미리보기', exact: true })).toBeVisible();
    await expect(panel.getByRole('link', { name: '전체 화면', exact: true })).toHaveAttribute(
      'href',
      new RegExp(`/notes/${noteId}$`)
    );
    await expect(panel.getByRole('button', { name: '편집 닫기' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '굵게' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'c6-panel 제거' })).toBeVisible();
    await expect(panel).toContainText('연결된 카드 1장');
    await expect(panel).toContainText('오늘 복습 예정');

    await panel.getByRole('tab', { name: '미리보기', exact: true }).click();
    await expect(panel.getByRole('region', { name: '카드 미리보기' })).toBeVisible();
    await panel.getByRole('tab', { name: '편집', exact: true }).click();
    await expect(panel.locator('#field-front')).toHaveValue(front);
    await panel.locator('#field-front').fill(updated);
    await panel.getByRole('button', { name: '변경 사항 저장', exact: true }).click();
  }

  await expect
    .poll(async () => {
      const notes = await localRows<NoteRow>(page, 'note');
      return notes.find((note) => note.id === noteId)?.fields.front;
    })
    .toBe(updated);
  await expect(page.getByText('저장했습니다.', { exact: true })).toBeVisible();

  if (!isPhone) {
    const panel = page.getByRole('complementary', { name: '노트 편집' });
    await panel.getByRole('button', { name: '편집 닫기' }).click();
    await expect(panel).toBeHidden();
  }
  await expectNoHorizontalOverflow(page);
});

test('C6 filter panel Escape closes from outside focus and closes the open list before the panel', async ({
  context
}) => {
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });

  const filterButton = page.getByRole('button', { name: '필터', exact: true });
  const panel = page.getByRole('region', { name: '상세 필터' });
  const search = page.getByRole('searchbox', { name: '검색' });

  await filterButton.click();
  await expect(panel).toBeVisible();
  await search.focus();
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(panel).toBeHidden();
  await expect(filterButton).toBeFocused();

  await filterButton.click();
  await expect(panel).toBeVisible();
  const deckChip = page.getByRole('combobox', { name: '그룹·덱' });
  await deckChip.focus();
  await deckChip.press('ArrowDown');
  const deckList = page.getByRole('listbox', { name: '그룹·덱' });
  await expect(deckList).toBeVisible();
  await expect(panel).toBeVisible();
  await deckChip.press('Escape');
  await expect(deckList).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(deckChip).toBeFocused();
  await deckChip.press('Escape');
  await expect(panel).toBeHidden();
  await expect(filterButton).toBeFocused();
});

async function inspectHitArea(locator: Locator): Promise<{
  width: number;
  height: number;
  hit: boolean;
  points: string[];
}> {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const points = [
      [cx - 20, cy],
      [cx + 20, cy],
      [cx, cy - 20],
      [cx, cy + 20]
    ];
    const results = points.map(([x, y]) => {
      const hit = document.elementFromPoint(x!, y!);
      const ok = hit === el || (hit !== null && el.contains(hit));
      return `${ok ? 'ok' : 'miss'}:${hit ? `${hit.tagName}.${hit.className}` : 'null'}`;
    });
    return {
      width: rect.width,
      height: rect.height,
      hit: results.every((result) => result.startsWith('ok:')),
      points: results
    };
  });
}

test('C6 touch targets expose a 44px hit area on phone and desktop row menus', async ({
  context
}, testInfo) => {
  const deckId = await seedDeck({ name: unique('C6 Touch Deck') });
  const front = unique('C6 touch note');
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front, back: 'touch back' }
  });

  const isPhone = testInfo.project.name.includes('phone');
  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });

  if (isPhone) {
    const filterButton = page.locator('.filter-chips .filter-button');
    await expect(filterButton).toBeVisible();
    await filterButton.scrollIntoViewIfNeeded();
    const filterHit = await inspectHitArea(filterButton);
    expect(filterHit.hit, `filter button hit area ${JSON.stringify(filterHit)}`).toBe(true);

    const deckChip = page.locator('.filter-chips .deck-filter');
    const deckSelect = deckChip.getByRole('combobox', { name: '그룹·덱' });
    await deckSelect.scrollIntoViewIfNeeded();
    const selectRect = await deckSelect.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(selectRect.height).toBe(26);
    expect(selectRect.width).toBeGreaterThanOrEqual(44);
    const chipHit = await inspectHitArea(deckSelect);
    expect(chipHit.hit, `deck chip hit area ${JSON.stringify(chipHit)}`).toBe(true);

    await revealNoteRow(page, front);
    await page.getByRole('checkbox', { name: `${front} 선택` }).check();
    const bulk = page.getByRole('region', { name: '선택한 노트 작업' });
    await expect(bulk).toBeVisible();
    const clearHit = await inspectHitArea(bulk.getByRole('button', { name: '선택 해제' }));
    expect(clearHit.hit, `bulk clear hit area ${JSON.stringify(clearHit)}`).toBe(true);
    const holdHit = await inspectHitArea(bulk.getByRole('button', { name: '보류', exact: true }));
    expect(holdHit.hit, `bulk action hit area ${JSON.stringify(holdHit)}`).toBe(true);
    await expectNoHorizontalOverflow(page);
    return;
  }

  const rowMenu = page.locator('tbody tr .row-menu .menu-trigger').first();
  await expect(rowMenu).toBeVisible();
  const menuHit = await inspectHitArea(rowMenu);
  expect(menuHit.hit, 'row menu hit area').toBe(true);
});
