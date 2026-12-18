import { eq } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { note } from '../../src/lib/server/db/schema.js';
import {
  expectNoHorizontalOverflow,
  openWithSession,
  seedDeck,
  seedNote,
  unique,
  waitForHome,
  withDb
} from './helpers';

test('C1 shell: AI review pending badge, sidebar collapse persistence and mobile header', async ({
  context
}) => {
  const existingCounted = await withDb(
    (db) =>
      db
        .select({ status: note.status, deletedAt: note.deletedAt })
        .from(note)
        .all()
        .filter(
          (row) =>
            row.deletedAt === null && (row.status === 'draft' || row.status === 'pending_delete')
        ).length
  );
  const expectedCount = existingCounted + 3;
  const deckId = await seedDeck({ name: unique('C1 Deck') });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: unique('C1 active 1'), back: '뒤' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: { front: unique('C1 active 2'), back: '뒤' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    status: 'draft',
    fields: { front: unique('C1 draft 1'), back: '뒤' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    status: 'draft',
    fields: { front: unique('C1 draft 2'), back: '뒤' }
  });
  await seedNote({
    deckId,
    notetype: 'basic',
    status: 'pending_delete',
    fields: { front: unique('C1 pending delete'), back: '뒤' }
  });
  const deleted = await seedNote({
    deckId,
    notetype: 'basic',
    status: 'draft',
    fields: { front: unique('C1 deleted draft'), back: '뒤' }
  });
  await withDb((db) =>
    db.update(note).set({ deletedAt: Date.now() }).where(eq(note.id, deleted.noteId)).run()
  );

  const page = await openWithSession(context);
  await waitForHome(page);
  const isPhone = test.info().project.name.includes('phone');
  const expectedLabel = `검토 대기 ${expectedCount}건`;
  const expectedBadge = expectedCount > 99 ? '99+' : String(expectedCount);
  const notesLink = page.getByRole('link', { name: expectedLabel, exact: true });
  await expect(notesLink).toBeVisible({ timeout: 20_000 });
  await expect(notesLink.locator('.badge')).toHaveText(expectedBadge);

  if (!isPhone) {
    const sidebar = page.locator('aside.sidebar');
    await expect(sidebar).toBeVisible();
    await expect(page.getByRole('button', { name: /테마:/ })).toHaveCount(0);
    const collapse = page.getByRole('button', { name: '사이드바 접기' });
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await collapse.focus();
    await page.keyboard.press('Enter');
    const expand = page.getByRole('button', { name: '사이드바 펼치기' });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(await sidebar.evaluate((element) => element.classList.contains('collapsed'))).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('dims.sidebar'))).toBe('collapsed');
    const width = await sidebar.evaluate((element) =>
      Math.round(element.getBoundingClientRect().width)
    );
    expect(width).toBe(64);
    await expect(notesLink).toBeVisible();
    await expect(notesLink).toHaveAttribute('aria-label', expectedLabel);

    await page.reload();
    await waitForHome(page);
    expect(
      await page
        .locator('aside.sidebar')
        .evaluate((element) => element.classList.contains('collapsed'))
    ).toBe(true);
    await expect(page.getByRole('button', { name: '사이드바 펼치기' })).toBeVisible();
    await expect(page.getByRole('link', { name: expectedLabel, exact: true })).toBeVisible();

    await page.goto('/import');
    await expect(page.getByRole('link', { name: '설정', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    );
    await page.goto('/');
    await waitForHome(page);
    const status = page.locator('button.status').first();
    await expect(status).toContainText('동기화 완료');
    await expect(status).toContainText(/미전송 0건/);

    await page.getByRole('button', { name: '사이드바 펼치기' }).click();
    expect(
      await page
        .locator('aside.sidebar')
        .evaluate((element) => element.classList.contains('collapsed'))
    ).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('dims.sidebar'))).toBe('expanded');
    await expectNoHorizontalOverflow(page);
  } else {
    const header = page.locator('header.mobile-header');
    await expect(header).toBeVisible();
    await expect(header).toContainText('Dims');
    await expect(header.locator('button.status')).toContainText('동기화 완료');
    await expect(page.getByRole('button', { name: /사이드바/ })).toHaveCount(0);
    await expect(page.locator('.mobile-status')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    for (const path of ['/notes', '/settings']) {
      await page.goto(path);
      await expect(page.locator('header.mobile-header')).toBeVisible();
      await expect(page.locator('header.mobile-header button.status')).toContainText('동기화 완료');
      await expectNoHorizontalOverflow(page);
    }
  }
});
