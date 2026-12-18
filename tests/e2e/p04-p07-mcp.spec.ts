import { expect, test } from '@playwright/test';
import {
  goOffline,
  localRows,
  openWithSession,
  seedDeck,
  seedMcpDraftNote,
  seedMcpPendingDelete,
  serverNoteRow,
  unique
} from './helpers';

test('P04 AI review: local draft/pending_delete list, approve draft into study queue, confirm delete', async ({
  context
}, testInfo) => {
  const isPhone = testInfo.project.name.includes('phone');
  const deckName = unique('M5 Review Deck');
  const deckId = await seedDeck({ name: deckName });
  const draftTitle = unique('MCP Draft');
  const pendingTitle = unique('MCP Pending');
  const draftId = await seedMcpDraftNote({
    deckId,
    front: draftTitle,
    back: `${draftTitle} back`
  });
  const pendingId = await seedMcpDraftNote({
    deckId,
    front: pendingTitle,
    back: `${pendingTitle} back`
  });
  await seedMcpPendingDelete(pendingId);

  const page = await openWithSession(context, { path: '/notes' });
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.getByRole('button', { name: /^AI 검토/ }).click();

  await expect(page.getByText(draftTitle, { exact: true }).first()).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByText(pendingTitle, { exact: true }).first()).toBeVisible();
  if (isPhone) {
    await expect(
      page.locator('ul.mobile-card-list li.mobile-card').filter({ hasText: draftTitle })
    ).toHaveCount(1);
    await expect(
      page.locator('ul.mobile-card-list li.mobile-card').filter({ hasText: pendingTitle })
    ).toHaveCount(1);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
  } else {
    await expect(
      page.locator('ul.review-cards li.review-card').filter({ hasText: draftTitle })
    ).toHaveCount(1);
    await expect(
      page.locator('ul.review-cards li.review-card').filter({ hasText: pendingTitle })
    ).toHaveCount(1);
    await expect(page.locator('.list-count')).toHaveText(/^추가 \d+ · 삭제 \d+$/);
    await page.getByRole('button', { name: `${pendingTitle} 앞뒤 미리보기` }).click();
  }
  await expect(page.getByText('복구 불가 주의').first()).toBeVisible();

  if (!isPhone) {
    await page.getByRole('button', { name: `${draftTitle} 앞뒤 미리보기` }).click();
  }
  await page.getByRole('button', { name: `${draftTitle} 추가 승인` }).click();
  await expect
    .poll(async () => (await serverNoteRow(draftId))?.status, { timeout: 20_000 })
    .toBe('active');
  await expect
    .poll(
      async () => {
        const rows = await localRows<Record<string, unknown>>(page, 'note');
        return rows.find((row) => row['id'] === draftId)?.['status'];
      },
      { timeout: 20_000 }
    )
    .toBe('active');

  // The approved draft is now part of the local study queue.
  await page.goto(`/study/${deckId}`);
  await expect(page.getByText(draftTitle).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(pendingTitle)).toHaveCount(0);

  await page.goto('/notes');
  await page.getByRole('button', { name: /^AI 검토/ }).click();
  await expect(page.getByText(pendingTitle, { exact: true }).first()).toBeVisible({
    timeout: 20_000
  });
  await expect(page.getByText(draftTitle, { exact: true })).toHaveCount(0);

  if (!isPhone) {
    await page.getByRole('button', { name: `${pendingTitle} 앞뒤 미리보기` }).click();
  }
  await page.getByRole('button', { name: `${pendingTitle} 삭제 확정` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('복구할 수 없습니다');
  await dialog.getByRole('button', { name: '삭제 확정', exact: true }).click();

  await expect
    .poll(async () => (await serverNoteRow(pendingId))?.deletedAt, { timeout: 20_000 })
    .not.toBeNull();
  await expect(page.getByText(pendingTitle, { exact: true })).toHaveCount(0, { timeout: 20_000 });
});

test('P04 AI review: rejects a draft, cancels a pending delete and approves remaining items', async ({
  context
}, testInfo) => {
  const isPhone = testInfo.project.name.includes('phone');
  const deckId = await seedDeck({ name: unique('M5 Review Bulk Deck') });
  const rejectTitle = unique('Reject Draft');
  const cancelTitle = unique('Cancel Delete');
  const bulkTitle = unique('Bulk Approve');
  const rejectId = await seedMcpDraftNote({ deckId, front: rejectTitle, back: 'b' });
  const cancelId = await seedMcpDraftNote({ deckId, front: cancelTitle, back: 'b' });
  await seedMcpPendingDelete(cancelId);
  const bulkId = await seedMcpDraftNote({ deckId, front: bulkTitle, back: 'b' });

  const page = await openWithSession(context, { path: '/notes' });
  await page.getByRole('button', { name: /^AI 검토/ }).click();
  await expect(page.getByText(rejectTitle, { exact: true }).first()).toBeVisible({
    timeout: 20_000
  });

  if (!isPhone) {
    await page.getByRole('button', { name: `${rejectTitle} 앞뒤 미리보기` }).click();
  }
  await page.getByRole('button', { name: `${rejectTitle} 초안 삭제` }).click();
  await expect
    .poll(async () => (await serverNoteRow(rejectId))?.deletedAt, { timeout: 20_000 })
    .not.toBeNull();

  if (!isPhone) {
    await page.getByRole('button', { name: `${cancelTitle} 앞뒤 미리보기` }).click();
  }
  await page.getByRole('button', { name: `${cancelTitle} 삭제 취소` }).click();
  await expect
    .poll(async () => (await serverNoteRow(cancelId))?.status, { timeout: 20_000 })
    .toBe('active');

  if (isPhone) {
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('button', { name: `${bulkTitle} 추가 승인` }).click();
  } else {
    await page.getByRole('checkbox', { name: `${bulkTitle} 선택` }).check();
    const bulkBar = page.getByRole('region', { name: '선택한 제안 일괄 처리' });
    await expect(bulkBar).toBeVisible();
    await expect(bulkBar).toContainText('1개 선택됨');
    await bulkBar.getByRole('button', { name: '일괄 승인' }).click();
  }
  await expect
    .poll(async () => (await serverNoteRow(bulkId))?.status, { timeout: 20_000 })
    .toBe('active');
  await expect(page.getByText(bulkTitle, { exact: true })).toHaveCount(0, { timeout: 20_000 });
});

test('P07 MCP tokens: issue shows the raw token once, closes it, revokes, and records activity', async ({
  context
}) => {
  const tokenName = unique('M5 Token');
  const page = await openWithSession(context, { path: '/settings?tab=tokens' });
  await expect(page.getByRole('heading', { name: '설정', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('section[aria-label="MCP 접근 토큰"]')).toBeVisible({
    timeout: 20_000
  });
  await expect(page.locator('body')).toContainText('Authorization: Bearer <토큰>');
  await expect(page.locator('body')).toContainText('<발급한 토큰>');

  await page.getByRole('button', { name: '토큰 발급' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('이름').fill(tokenName);
  await dialog.getByRole('button', { name: '토큰 발급', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '새 MCP 토큰이 발급되었습니다' })).toBeVisible();
  const raw = await dialog.getByLabel('토큰 원문').inputValue();
  expect(raw.length).toBeGreaterThan(20);
  await expect(dialog).toContainText('보안을 위해 창을 닫으면 토큰 원문을 다시 볼 수 없습니다.');
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(stored).not.toContain(raw);

  await dialog.getByRole('button', { name: /닫기/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('body')).not.toContainText(raw);
  const tokenSection = page.locator('section[aria-label="MCP 접근 토큰"]');
  await expect(tokenSection).toContainText(tokenName, { timeout: 10_000 });
  await expect(tokenSection).toContainText('사용 중');

  await page.getByRole('button', { name: '토큰 발급' }).first().click();
  const reopened = page.getByRole('dialog');
  await expect(reopened.getByRole('heading', { name: 'MCP 토큰 발급' })).toBeVisible();
  await expect(reopened.getByLabel('토큰 원문')).toHaveCount(0);
  await expect(reopened).not.toContainText(raw);
  await reopened.getByRole('button', { name: '취소', exact: true }).click();
  await expect(reopened).toBeHidden();

  await page.getByRole('button', { name: `${tokenName} 폐기` }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('토큰을 폐기할까요?');
  await confirm.getByRole('button', { name: '폐기', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(tokenSection).toContainText('폐기됨', { timeout: 10_000 });

  const auditSection = page.locator('section[aria-label="활동 기록"]');
  await expect(auditSection).toContainText('토큰 발급', { timeout: 10_000 });
  await expect(auditSection).toContainText('토큰 폐기');
  await expect(auditSection).toContainText('UI');
});

test('P04 offline: review list stays visible from the local copy while action buttons are disabled', async ({
  context
}) => {
  const deckId = await seedDeck({ name: unique('M5 Offline Review Deck') });
  const draftTitle = unique('Offline Draft');
  await seedMcpDraftNote({ deckId, front: draftTitle, back: 'offline back' });

  const page = await openWithSession(context, { path: '/notes' });
  await page.getByRole('button', { name: /^AI 검토/ }).click();
  await expect(page.getByText(draftTitle, { exact: true }).first()).toBeVisible({
    timeout: 20_000
  });

  await goOffline(context, page);
  await expect(page.getByText(draftTitle, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('인터넷에 연결되면 처리할 수 있습니다')).toBeVisible();
  for (const name of [`${draftTitle} 초안 삭제`, `${draftTitle} 추가 승인`]) {
    await expect(page.getByRole('button', { name })).toBeDisabled();
  }
  await expect(page.getByRole('button', { name: `${draftTitle} 앞뒤 미리보기` })).toBeEnabled();
});
