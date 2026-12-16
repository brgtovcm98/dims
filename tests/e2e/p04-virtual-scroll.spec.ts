import { expect, test, type Page } from '@playwright/test';
import { openWithSession, seedDeck, unique } from './helpers';
import type { BrowserContext } from '@playwright/test';
import { NOTE_TABLE_ROW_HEIGHT } from '../../src/lib/ui/notes/virtual.js';

const SEED_COUNT = 3000;
const NEEDLE_INDEX = 2500;
const DOM_ROW_CAP = 40;

async function seedLocalNotes(
  page: Page,
  input: { deckId: string; count: number; needle: string; needleIndex: number }
): Promise<void> {
  await page.evaluate(async ({ deckId, count, needle, needleIndex }) => {
    const now = Date.now();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['note', 'card'], 'readwrite');
      const notes = tx.objectStore('note');
      const cards = tx.objectStore('card');
      for (let index = 0; index < count; index += 1) {
        const suffix = String(index).padStart(12, '0');
        const noteId = `01900000-0000-7000-8000-${suffix}`;
        const cardId = `01900000-0000-7000-9000-${suffix}`;
        const sortText = `Virtual note ${String(index).padStart(4, '0')}${
          index === needleIndex ? ` ${needle}` : ''
        }`;
        notes.put({
          id: noteId,
          deck_id: deckId,
          notetype: 'basic',
          version_id: 'basic@1',
          fields: { front: sortText, back: `Virtual back ${index}` },
          sort_text: sortText,
          checksum: index + 1,
          status: 'active',
          source: 'ui',
          source_ref: null,
          created_at: now,
          updated_at: now,
          deleted_at: null,
          device_id: null,
          server_seq: 1_000_000 + index
        });
        cards.put({
          id: cardId,
          note_id: noteId,
          template_id: null,
          card_ord: 0,
          deck_id: deckId,
          state: 0,
          due_at: now,
          stability: null,
          stability_fast: null,
          difficulty: null,
          step: 0,
          reps: 0,
          lapses: 0,
          last_review_at: null,
          suspended: 0,
          buried_until: null,
          model_version: 'FSRS-7',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          device_id: null,
          server_seq: 1_000_000 + index
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, input);
}

function rowSelector(isPhone: boolean): string {
  return isPhone
    ? 'ul.card-list li.note-card[data-note-card]'
    : 'table[aria-label="노트 목록"] tbody tr[data-note-row]';
}

function scrollerSelector(isPhone: boolean): string {
  return isPhone ? '.card-scroller' : '.table-wrap';
}

async function openSeededNotes(context: BrowserContext, input: { deckId: string; needle: string }) {
  const page = await openWithSession(context, { path: '/' });
  await seedLocalNotes(page, {
    deckId: input.deckId,
    count: SEED_COUNT,
    needle: input.needle,
    needleIndex: NEEDLE_INDEX
  });
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('.notes-screen p.count')).toHaveText(/^\d+ \/ \d+개$/, {
    timeout: 20_000
  });
  return page;
}

test('P04 virtual scroll: bounded DOM rows, scroll changes rows, search resets to top', async ({
  context
}, testInfo) => {
  const isPhone = testInfo.project.name.includes('phone');
  const deckId = await seedDeck({ name: unique('Virtual Deck') });
  const needle = unique('needle').toLowerCase();
  const page = await openSeededNotes(context, { deckId, needle });
  const rows = page.locator(rowSelector(isPhone));
  const count = page.locator('.notes-screen p.count');
  const scroller = page.locator(scrollerSelector(isPhone));

  const totalText = (await count.textContent()) ?? '';
  const totalVisible = Number(totalText.split('/')[0]?.trim());
  expect(totalVisible).toBeGreaterThanOrEqual(SEED_COUNT);
  await expect.poll(() => rows.count()).toBeGreaterThan(0);
  expect(await rows.count()).toBeLessThanOrEqual(DOM_ROW_CAP);
  if (!isPhone) {
    await expect(page.locator('table[aria-label="노트 목록"]')).toHaveAttribute(
      'aria-rowcount',
      String(totalVisible + 1)
    );
  }
  await expect(rows.first()).toHaveAttribute('data-row-index', '0');

  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(async () => Number(await rows.first().getAttribute('data-row-index')))
    .toBeGreaterThan(100);
  expect(await rows.count()).toBeLessThanOrEqual(DOM_ROW_CAP);

  await page.locator('.notes-screen input[type="search"]').fill(needle);
  await expect(count).toHaveText(/^1 \/ \d+개$/);
  await expect(rows.first()).toContainText(needle);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(rows.first()).toHaveAttribute('data-row-index', '0');

  await page.locator('.notes-screen input[type="search"]').fill('');
  await expect
    .poll(async () => Number((await count.textContent())?.split('/')[0]?.trim()))
    .toBe(totalVisible);
  await expect.poll(() => rows.count()).toBeGreaterThan(0);
  await expect(rows.first()).toHaveAttribute('data-row-index', '0');
});

test('P04 virtual scroll: select-all covers filtered notes, keyboard focus and panel keep scroll', async ({
  context
}, testInfo) => {
  const isPhone = testInfo.project.name.includes('phone');
  const deckId = await seedDeck({ name: unique('Virtual Select Deck') });
  const needle = unique('needle').toLowerCase();
  const page = await openSeededNotes(context, { deckId, needle });
  const rows = page.locator(rowSelector(isPhone));
  const count = page.locator('.notes-screen p.count');
  const scroller = page.locator(scrollerSelector(isPhone));
  const bulk = page.getByRole('region', { name: '선택한 노트 작업' });
  const selectAll = page.getByRole('checkbox', { name: '전체 선택' });

  await expect.poll(() => rows.count()).toBeGreaterThan(0);
  const totalVisible = Number(((await count.textContent()) ?? '').split('/')[0]?.trim());
  expect(await rows.count()).toBeLessThanOrEqual(DOM_ROW_CAP);

  await selectAll.click();
  await expect(bulk).toBeVisible();
  await expect(bulk).toContainText(`${totalVisible}개 선택됨`);
  await expect(selectAll).toBeChecked();
  await selectAll.click();
  await expect(bulk).toBeHidden();
  await expect(selectAll).not.toBeChecked();

  await page.locator('.notes-screen input[type="search"]').fill(needle);
  await expect(count).toHaveText(/^1 \/ \d+개$/);
  await selectAll.click();
  await expect(bulk).toContainText('1개 선택됨');
  await selectAll.click();
  await expect(bulk).toBeHidden();
  await page.locator('.notes-screen input[type="search"]').fill('');
  await expect
    .poll(async () => Number((await count.textContent())?.split('/')[0]?.trim()))
    .toBe(totalVisible);
  await expect.poll(() => rows.count()).toBeGreaterThan(0);

  if (isPhone) return;

  await scroller.evaluate((el) => {
    el.scrollTop = 2000;
  });
  await expect
    .poll(async () => Number(await rows.first().getAttribute('data-row-index')))
    .toBeGreaterThan(0);
  const beforePanelScroll = await scroller.evaluate((el) => el.scrollTop);
  const visibleRowIndex = Math.ceil(beforePanelScroll / NOTE_TABLE_ROW_HEIGHT) + 1;
  await page
    .locator(`table[aria-label="노트 목록"] tbody tr[data-row-index="${visibleRowIndex}"]`)
    .getByRole('link')
    .click();
  const panel = page.getByRole('complementary', { name: '노트 편집' });
  await expect(panel).toBeVisible({ timeout: 20_000 });
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(beforePanelScroll);
  await panel.getByRole('button', { name: '편집 닫기' }).click();
  await expect(panel).toBeHidden();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(beforePanelScroll);

  const startRow = page.locator(
    `table[aria-label="노트 목록"] tbody tr[data-row-index="${visibleRowIndex}"]`
  );
  await startRow.focus();
  await startRow.press('ArrowDown');
  await expect(page.locator(`${rowSelector(false)}:focus`)).toHaveAttribute(
    'data-row-index',
    String(visibleRowIndex + 1)
  );

  await page.keyboard.press('End');
  await expect(page.locator(`${rowSelector(false)}:focus`)).toHaveAttribute(
    'data-row-index',
    String(totalVisible - 1)
  );
  expect(await rows.count()).toBeLessThanOrEqual(DOM_ROW_CAP);

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(
    page.locator(`${rowSelector(false)}[data-row-index="${totalVisible - 1}"]`)
  ).toHaveCount(1);
  await expect(page.locator(`${rowSelector(false)}:focus`)).toHaveAttribute(
    'data-row-index',
    String(totalVisible - 1)
  );

  await page.keyboard.press('Home');
  await expect(page.locator(`${rowSelector(false)}:focus`)).toHaveAttribute('data-row-index', '0');
  await page.keyboard.press('PageDown');
  await expect
    .poll(async () =>
      Number(await page.locator(`${rowSelector(false)}:focus`).getAttribute('data-row-index'))
    )
    .toBeGreaterThan(0);
});
