import { expect, test } from '@playwright/test';
import {
  openWithSession,
  rateCurrent,
  seedDeck,
  seedNote,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

test('group study mixes cards from decks in the same group', async ({ context }) => {
  const group = unique('Group3');
  const firstName = unique('Alpha');
  const secondName = unique('Beta');
  const first = await seedDeck({ name: firstName, groupName: group });
  const second = await seedDeck({ name: secondName, groupName: group });
  await seedNote({
    deckId: first,
    notetype: 'basic',
    fields: { front: 'alpha-front', back: 'alpha-back' }
  });
  await seedNote({
    deckId: second,
    notetype: 'basic',
    fields: { front: 'beta-front', back: 'beta-back' }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, firstName);

  const groupRow = page.locator('tr.group-row').filter({ hasText: group });
  if (test.info().project.name === 'phone-chromium') {
    await groupRow.getByRole('button', { name: `${group} 그룹 메뉴` }).click();
    await page.getByRole('menuitem', { name: '그룹 학습' }).press('Enter');
  } else {
    await groupRow.getByRole('link', { name: '그룹 학습' }).press('Enter');
  }
  await expect(page).toHaveURL(/\/study\/group\?name=/);

  const seen = new Set<string>();
  for (let step = 0; step < 6; step += 1) {
    const finished = await page.getByRole('heading', { name: '오늘 학습 끝' }).count();
    if (finished > 0) break;

    const reveal = page.getByRole('button', { name: '정답 보기', exact: true });
    if ((await reveal.count()) === 0) {
      await rateCurrent(page);
      continue;
    }

    const text = await page.locator('body').innerText();
    const marker = ['alpha-front', 'beta-front'].find((value) => text.includes(value));
    expect(marker, `unexpected study card: ${text.slice(0, 200)}`).toBeDefined();
    seen.add(marker!);

    await reveal.click();
    await expect(
      page.getByText(marker === 'alpha-front' ? 'alpha-back' : 'beta-back')
    ).toBeVisible();
    await page.waitForTimeout(450);
    await rateCurrent(page);
  }

  expect(seen).toEqual(new Set(['alpha-front', 'beta-front']));
});
