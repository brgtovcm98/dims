import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import type { CardRow, NoteRow, ReviewLogRow } from '../../src/lib/client/db/tables.js';
import { device } from '../../src/lib/server/db/schema.js';
import {
  chooseNoteType,
  fillField,
  goOffline,
  goOnline,
  localOutbox,
  localRows,
  localSyncState,
  openDeviceContext,
  openSecondDevice,
  rateCurrent,
  revealNoteRow,
  saveNote,
  seedDeck,
  seedNote,
  serverCardRow,
  serverNoteRow,
  serverReviewLogRows,
  syncNowAndWait,
  TEST_PASSWORD,
  unique,
  waitForDeck,
  waitForHome,
  withDb
} from './helpers';

function studyCardArea(page: Page) {
  return page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' });
}

// The phone study header has no sync status button; trigger manual sync from home.
async function homeForPhoneSync(page: Page): Promise<void> {
  if (test.info().project.name.includes('phone')) {
    await page.goto('/');
    await waitForHome(page);
  }
}

test('two-device sync: note add, edit and review pull to the other device', async ({
  browser,
  context
}) => {
  const deckName = unique('Sync Deck');
  const deckId = await seedDeck({ name: deckName });
  const reviewDeckName = unique('Sync Review Deck');
  const reviewDeckId = await seedDeck({ name: reviewDeckName });
  const reviewFront = unique('sync-review-front');
  const reviewSeed = await seedNote({
    deckId: reviewDeckId,
    notetype: 'basic',
    fields: { front: reviewFront, back: 'sync-review-back' },
    cardOverrides: { state: 2, dueAt: Date.now() }
  });
  const reviewCardId = reviewSeed.cardIds[0];

  const deviceA = await openDeviceContext(context, { name: 'Sync device A' });
  const pageA = deviceA.page;
  await waitForHome(pageA);
  await waitForDeck(pageA, deckName);

  const deviceB = await openSecondDevice(browser, { name: 'Sync device B' });
  const pageB = deviceB.page;

  try {
    await waitForHome(pageB);
    await waitForDeck(pageB, deckName);

    expect(deviceA.session.deviceId).not.toBe(deviceB.session.deviceId);
    expect((await localSyncState(pageA)).device_id).toBe(deviceA.session.deviceId);
    expect((await localSyncState(pageB)).device_id).toBe(deviceB.session.deviceId);

    const addedFront = unique('sync-added-front');
    const editedFront = unique('sync-edited-front');

    await test.step('device A adds a note and device B pulls it', async () => {
      await pageA.goto('/notes/new');
      await expect(pageA.getByLabel('노트 유형')).toBeVisible();
      await chooseNoteType(pageA, 'basic');
      await pageA.getByLabel('덱').selectOption(deckId);
      await fillField(pageA, 'front', addedFront);
      await fillField(pageA, 'back', 'added-back');
      await saveNote(pageA);

      await expect
        .poll(async () =>
          (await localRows<NoteRow>(pageA, 'note')).some(
            (row) =>
              row.deck_id === deckId && row.fields.front === addedFront && row.deleted_at === null
          )
        )
        .toBe(true);
      const created = (await localRows<NoteRow>(pageA, 'note')).find(
        (row) => row.deck_id === deckId && row.fields.front === addedFront
      )!;

      await syncNowAndWait(pageA);
      await expect
        .poll(async () => (await serverNoteRow(created.id))?.fields.front ?? null, {
          timeout: 20_000
        })
        .toBe(addedFront);

      await syncNowAndWait(pageB);
      await expect
        .poll(
          async () =>
            (await localRows<NoteRow>(pageB, 'note')).find((row) => row.id === created.id)?.fields
              .front ?? null,
          { timeout: 20_000 }
        )
        .toBe(addedFront);
      await pageB.goto('/notes');
      await expect(pageB.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
      await expect(await revealNoteRow(pageB, addedFront)).toBeVisible();
    });

    await test.step('device A edits the note and device B pulls the edit', async () => {
      const addedRow = (await localRows<NoteRow>(pageA, 'note')).find(
        (row) => row.deck_id === deckId && row.fields.front === addedFront
      )!;

      // P04 on the phone covers the bottom status bar with table rows, so move
      // device B to home before requesting the pull.
      await pageB.goto('/');
      await waitForHome(pageB);
      await pageA.goto(`/notes/${addedRow.id}`);
      await expect(pageA.getByRole('heading', { name: '노트 편집' })).toBeVisible();
      await expect(pageA.locator('#field-front')).toHaveValue(addedFront);
      await fillField(pageA, 'front', editedFront);
      await fillField(pageA, 'back', 'edited-back');
      await saveNote(pageA);

      const editedRow = (await localRows<NoteRow>(pageA, 'note')).find(
        (row) => row.id === addedRow.id
      )!;
      expect(editedRow.updated_at).toBeGreaterThan(addedRow.updated_at);

      await syncNowAndWait(pageA);
      await expect
        .poll(async () => (await serverNoteRow(addedRow.id))?.fields.front ?? null, {
          timeout: 20_000
        })
        .toBe(editedFront);

      await syncNowAndWait(pageB);
      await expect
        .poll(
          async () => {
            const row = (await localRows<NoteRow>(pageB, 'note')).find(
              (item) => item.id === addedRow.id
            );
            return row ? `${row.fields.front}|${row.fields.back}|${row.updated_at}` : null;
          },
          { timeout: 20_000 }
        )
        .toBe(`${editedFront}|edited-back|${editedRow.updated_at}`);

      await pageB.goto('/notes');
      await expect(pageB.getByRole('heading', { name: '노트', exact: true })).toBeVisible();
      await expect(await revealNoteRow(pageB, editedFront)).toBeVisible();
      await pageB.getByRole('searchbox', { name: '검색' }).fill(addedFront);
      await expect(pageB.locator('.notes-screen p.count')).toHaveText(/^0 \/ \d+개$/);
      await expect(
        pageB.locator('tbody tr, ul.card-list li.note-card').filter({ hasText: addedFront })
      ).toHaveCount(0);
    });

    await test.step('device A reviews a card and device B pulls the review', async () => {
      await pageB.goto('/');
      await waitForHome(pageB);
      await pageA.goto(`/study/${reviewDeckId}`);
      await expect(studyCardArea(pageA)).toContainText(reviewFront);
      await rateCurrent(pageA, '쉬움');
      await expect(pageA.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();

      await homeForPhoneSync(pageA);
      await syncNowAndWait(pageA);
      await expect
        .poll(async () => (await serverReviewLogRows(reviewCardId)).length, { timeout: 20_000 })
        .toBe(1);
      await expect
        .poll(async () => (await serverCardRow(reviewCardId))?.reps ?? 0, { timeout: 20_000 })
        .toBeGreaterThanOrEqual(1);

      await syncNowAndWait(pageB);
      await expect
        .poll(
          async () =>
            (await localRows<CardRow>(pageB, 'card')).find((row) => row.id === reviewCardId)
              ?.reps ?? 0,
          { timeout: 20_000 }
        )
        .toBeGreaterThanOrEqual(1);

      const serverCard = await serverCardRow(reviewCardId);
      const localCardB = (await localRows<CardRow>(pageB, 'card')).find(
        (row) => row.id === reviewCardId
      )!;
      expect(localCardB.state).toBe(serverCard?.state);
      expect(localCardB.reps).toBe(serverCard?.reps);
      expect(localCardB.due_at).toBe(serverCard?.dueAt);
      expect(localCardB.last_review_at).toBe(serverCard?.lastReviewAt);

      await expect
        .poll(
          async () =>
            (await localRows<ReviewLogRow>(pageB, 'review_log')).filter(
              (row) => row.card_id === reviewCardId
            ).length,
          { timeout: 20_000 }
        )
        .toBeGreaterThanOrEqual(1);

      await pageB.goto(`/study/${reviewDeckId}`);
      await expect(pageB.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();
    });
  } finally {
    await deviceB.context.close();
  }
});

test('two-device sync: concurrent edits resolve by updated_at LWW and offline reviews merge', async ({
  browser,
  context
}) => {
  const lwwDeckName = unique('LWW Deck');
  const lwwDeckId = await seedDeck({ name: lwwDeckName });
  const originalFront = unique('lww-original-front');
  const lww = await seedNote({
    deckId: lwwDeckId,
    notetype: 'basic',
    fields: { front: originalFront, back: 'original-back' },
    tags: ['lww']
  });

  const mergeDeckName = unique('Merge Review Deck');
  const mergeDeckId = await seedDeck({ name: mergeDeckName });
  const mergeFront = unique('merge-review-front');
  const merged = await seedNote({
    deckId: mergeDeckId,
    notetype: 'basic',
    fields: { front: mergeFront, back: 'merge-review-back' },
    cardOverrides: { state: 2, dueAt: Date.now() }
  });
  const mergeCardId = merged.cardIds[0];

  const deviceA = await openDeviceContext(context, { name: 'Concurrent device A' });
  const deviceB = await openSecondDevice(browser, { name: 'Concurrent device B' });
  const pageA = deviceA.page;
  const pageB = deviceB.page;

  try {
    await waitForHome(pageA);
    await waitForHome(pageB);
    await waitForDeck(pageA, lwwDeckName);
    await waitForDeck(pageB, lwwDeckName);
    await expect
      .poll(async () =>
        (await localRows<NoteRow>(pageB, 'note')).some((row) => row.id === lww.noteId)
      )
      .toBe(true);

    await pageA.goto(`/notes/${lww.noteId}`);
    await pageB.goto(`/notes/${lww.noteId}`);
    await expect(pageA.getByRole('heading', { name: '노트 편집' })).toBeVisible();
    await expect(pageB.getByRole('heading', { name: '노트 편집' })).toBeVisible();
    await expect(pageA.locator('#field-front')).toHaveValue(originalFront);
    await expect(pageB.locator('#field-front')).toHaveValue(originalFront);

    const lwwAFront = unique('lww-A-edit');
    const lwwBFront = unique('lww-B-edit');
    let winnerUpdatedAt = 0;
    let reviewTimes: number[] = [];

    await test.step('offline edits on the same note keep the later updated_at', async () => {
      await goOffline(context, pageA);
      await goOffline(deviceB.context, pageB);

      await fillField(pageA, 'front', lwwAFront);
      await fillField(pageA, 'back', 'back-A');
      await saveNote(pageA);

      await fillField(pageB, 'front', lwwBFront);
      await fillField(pageB, 'back', 'back-B');
      await saveNote(pageB);

      const localA = (await localRows<NoteRow>(pageA, 'note')).find(
        (row) => row.id === lww.noteId
      )!;
      const localB = (await localRows<NoteRow>(pageB, 'note')).find(
        (row) => row.id === lww.noteId
      )!;
      expect(localA.fields.front).toBe(lwwAFront);
      expect(localB.fields.front).toBe(lwwBFront);
      expect(localB.updated_at).toBeGreaterThan(localA.updated_at);
      winnerUpdatedAt = localB.updated_at;
      expect(await localOutbox(pageA)).toHaveLength(1);
      expect(await localOutbox(pageB)).toHaveLength(1);

      // Newer B syncs first; older A arrives later and must not overwrite it.
      await goOnline(deviceB.context, pageB);
      await homeForPhoneSync(pageB);
      await syncNowAndWait(pageB);
      await expect
        .poll(async () => (await serverNoteRow(lww.noteId))?.fields.front ?? null, {
          timeout: 20_000
        })
        .toBe(lwwBFront);

      await goOnline(context, pageA);
      await homeForPhoneSync(pageA);
      await syncNowAndWait(pageA);
      await expect
        .poll(
          async () => {
            const row = (await localRows<NoteRow>(pageA, 'note')).find(
              (item) => item.id === lww.noteId
            );
            return row ? `${row.fields.front}|${row.fields.back}|${row.updated_at}` : null;
          },
          { timeout: 20_000 }
        )
        .toBe(`${lwwBFront}|back-B|${winnerUpdatedAt}`);

      const serverAfter = await serverNoteRow(lww.noteId);
      expect(serverAfter?.fields.front).toBe(lwwBFront);
      expect(serverAfter?.fields.back).toBe('back-B');
      expect(serverAfter?.updatedAt).toBe(winnerUpdatedAt);

      await pageA.goto('/notes');
      await expect(await revealNoteRow(pageA, lwwBFront)).toBeVisible();
      await pageA.getByRole('searchbox', { name: '검색' }).fill(lwwAFront);
      await expect(pageA.locator('.notes-screen p.count')).toHaveText(/^0 \/ \d+개$/);
      await expect(
        pageA.locator('tbody tr, ul.card-list li.note-card').filter({ hasText: lwwAFront })
      ).toHaveCount(0);

      await syncNowAndWait(pageB);
      const localBAfterPull = (await localRows<NoteRow>(pageB, 'note')).find(
        (row) => row.id === lww.noteId
      )!;
      expect(localBAfterPull.fields.front).toBe(lwwBFront);
      expect(localBAfterPull.updated_at).toBe(winnerUpdatedAt);
    });

    await test.step('offline reviews on the same card merge without overwriting logs', async () => {
      await pageA.goto(`/study/${mergeDeckId}`);
      await pageB.goto(`/study/${mergeDeckId}`);
      await expect(studyCardArea(pageA)).toContainText(mergeFront);
      await expect(studyCardArea(pageB)).toContainText(mergeFront);

      await goOffline(context, pageA);
      await goOffline(deviceB.context, pageB);

      await rateCurrent(pageA, '쉬움');
      await expect(pageA.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();
      const firstReviewTime = (await localRows<ReviewLogRow>(pageA, 'review_log')).find(
        (row) => row.card_id === mergeCardId
      )?.review_time;
      expect(firstReviewTime).toBeDefined();
      // Offline reviews must carry distinct wall-clock times; wait for the next ms.
      await expect
        .poll(() => Date.now(), { timeout: 5_000, intervals: [5, 10] })
        .toBeGreaterThan(firstReviewTime!);
      await rateCurrent(pageB, '쉬움');
      await expect(pageB.getByRole('heading', { name: '오늘 학습 끝' })).toBeVisible();

      const logsBeforeA = (await localRows<ReviewLogRow>(pageA, 'review_log')).filter(
        (row) => row.card_id === mergeCardId
      );
      const logsBeforeB = (await localRows<ReviewLogRow>(pageB, 'review_log')).filter(
        (row) => row.card_id === mergeCardId
      );
      expect(logsBeforeA).toHaveLength(1);
      expect(logsBeforeB).toHaveLength(1);
      reviewTimes = [logsBeforeA[0].review_time, logsBeforeB[0].review_time];
      expect(new Set(reviewTimes).size).toBe(2);

      await goOnline(context, pageA);
      await homeForPhoneSync(pageA);
      await syncNowAndWait(pageA);
      await expect
        .poll(async () => (await serverReviewLogRows(mergeCardId)).length, { timeout: 20_000 })
        .toBe(1);

      await goOnline(deviceB.context, pageB);
      await homeForPhoneSync(pageB);
      await syncNowAndWait(pageB);
      await expect
        .poll(async () => (await serverReviewLogRows(mergeCardId)).length, { timeout: 20_000 })
        .toBe(2);

      await syncNowAndWait(pageA);
      await syncNowAndWait(pageB);

      const serverLogs = await serverReviewLogRows(mergeCardId);
      expect(serverLogs).toHaveLength(2);
      expect(new Set(serverLogs.map((row) => row.deviceId))).toEqual(
        new Set([deviceA.session.deviceId, deviceB.session.deviceId])
      );
      expect(new Set(serverLogs.map((row) => row.reviewTime))).toEqual(new Set(reviewTimes));

      const serverCard = await serverCardRow(mergeCardId);
      expect(serverCard).toBeDefined();
      for (const page of [pageA, pageB]) {
        await expect
          .poll(
            async () =>
              (await localRows<ReviewLogRow>(page, 'review_log')).filter(
                (row) => row.card_id === mergeCardId && reviewTimes.includes(row.review_time)
              ).length,
            { timeout: 20_000 }
          )
          .toBeGreaterThanOrEqual(2);
        const localCard = (await localRows<CardRow>(page, 'card')).find(
          (row) => row.id === mergeCardId
        )!;
        expect(localCard.state).toBe(serverCard?.state);
        expect(localCard.due_at).toBe(serverCard?.dueAt);
        expect(localCard.stability).toBe(serverCard?.stability);
        expect(localCard.stability_fast).toBe(serverCard?.stabilityFast);
        expect(localCard.difficulty).toBe(serverCard?.difficulty);
        expect(localCard.step).toBe(serverCard?.step);
        expect(localCard.reps).toBe(serverCard?.reps);
        expect(localCard.lapses).toBe(serverCard?.lapses);
        expect(localCard.last_review_at).toBe(serverCard?.lastReviewAt);
      }
    });
  } finally {
    await deviceB.context.close();
  }
});

test('D12: changed device blocks sync across reload and direct entry until the user chooses', async ({
  context
}) => {
  const { page, session } = await openDeviceContext(context, { name: 'D12 pending device' });
  try {
    await waitForHome(page);
    await goOffline(context, page);
    const deckName = unique('D12 pending deck');
    await page.getByRole('button', { name: '덱 만들기', exact: true }).first().click();
    await page.getByRole('textbox', { name: '덱 이름*', exact: true }).fill(deckName);
    await page.getByRole('dialog').getByRole('button', { name: '덱 만들기', exact: true }).click();
    await expect(page.getByRole('link', { name: deckName })).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(async () => (await localOutbox(page)).length, { timeout: 10_000 })
      .toBeGreaterThan(0);

    await withDb((db) =>
      db.update(device).set({ revokedAt: Date.now() }).where(eq(device.id, session.deviceId)).run()
    );
    await context.setOffline(false);
    await page.goto('/login');

    const pushes: Array<{
      device_id?: string;
      ack_seq?: number;
      ops?: Array<{ device_seq: number; entity?: string }>;
    }> = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/v1/sync/push')) {
        pushes.push(request.postDataJSON() as (typeof pushes)[number]);
      }
    });

    await page.getByLabel('비밀번호', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('heading', { name: '기기 변경 확인' })).toBeVisible();
    await expect(dialog).toContainText(/변경 [1-9]\d*건/);
    await page.waitForLoadState('networkidle');
    expect(pushes).toHaveLength(0);

    await page.reload();
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('heading', { name: '기기 변경 확인' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(pushes).toHaveLength(0);

    await page.goto('/');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('heading', { name: '기기 변경 확인' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(pushes).toHaveLength(0);
    const stateBefore = await localSyncState(page);
    expect(stateBefore.device_id).not.toBe(session.deviceId);

    await dialog.getByRole('button', { name: '새 기기로 보내기', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    await expect.poll(() => pushes.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const first = pushes[0]!;
    expect(first.device_id).toBe(stateBefore.device_id);
    expect(first.device_id).not.toBe(session.deviceId);
    expect(first.ack_seq).toBe(0);
    expect(first.ops?.map((op) => op.device_seq)).toEqual(
      Array.from({ length: first.ops?.length ?? 0 }, (_, index) => index + 1)
    );
    expect(first.ops?.some((op) => op.entity === 'deck')).toBe(true);
  } finally {
    await context.close();
  }
});
