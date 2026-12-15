import { expect, test, type Page } from '@playwright/test';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';
import {
  openWithSession,
  seedCustomType,
  seedDeck,
  seedNote,
  unique,
  waitForDeck,
  waitForHome
} from './helpers';

const ATTACK_CSS = '.card { position: fixed; inset: 0; z-index: 9999; background: white; }';

const CASES: ReadonlyArray<{ name: string; css: string; theme: 'light' | 'dark' }> = [
  {
    name: 'plain position fixed',
    css: ATTACK_CSS,
    theme: 'light'
  },
  {
    name: ':host containment bypass',
    css: `:host(.card-host) { contain: none !important; overflow: visible !important; } ${ATTACK_CSS}`,
    theme: 'light'
  },
  {
    name: ':host containment bypass in dark mode',
    css: `:host(.card-host) { contain: none !important; overflow: visible !important; } ${ATTACK_CSS}`,
    theme: 'dark'
  },
  {
    name: '@layer containment bypass in dark mode',
    css: `@layer evil { :host(.card-host) { contain: none !important; overflow: visible !important; } ${ATTACK_CSS} }`,
    theme: 'dark'
  }
];

function attackDefinition(css: string): NoteTypeDefinition {
  return {
    fields: [
      { id: 'front', name: '앞면', kind: 'markdown', required: true },
      { id: 'back', name: '뒷면', kind: 'markdown', required: false }
    ],
    sort_field_id: 'front',
    templates: [
      {
        id: 't1',
        name: '공격 템플릿',
        mode: 'html',
        front_html: '<div class="evil-front">{{front}}</div>',
        back_html: '<div class="evil-back">{{back}}</div>'
      }
    ],
    css
  };
}

async function setThemeAndStudy(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.dataset.theme))
    .toBe(theme);
}

async function localReviewCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<number>((resolve, reject) => {
        const tx = db.transaction('review_log', 'readonly');
        const request = tx.objectStore('review_log').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

for (const attack of CASES) {
  test(`CSS containment keeps study rating controls clickable: ${attack.name}`, async ({
    context
  }) => {
    const definition = attackDefinition(attack.css);
    const custom = await seedCustomType({ name: unique('CSS attack type'), definition });
    const deckName = unique('CSS attack deck');
    const deckId = await seedDeck({ name: deckName });
    await seedNote({
      deckId,
      notetype: custom.typeId,
      versionId: custom.versionId,
      definition,
      fields: { front: '공격 카드 앞면', back: '공격 카드 뒷면' }
    });

    const page = await openWithSession(context);
    await waitForHome(page);
    await waitForDeck(page, deckName);
    await setThemeAndStudy(page, attack.theme);

    await page.getByRole('link', { name: deckName }).press('Enter');
    await expect(page).toHaveURL(/\/study\//);
    await expect(page.getByRole('group', { name: '학습 카드 (탭하면 정답 보기)' })).toBeVisible();

    const host = page.locator('.card-host').first();
    await expect(host).toHaveAttribute('data-card-mode', 'html');
    await expect
      .poll(async () =>
        host.evaluate((element) => Boolean(element.shadowRoot?.querySelector('.card.front')))
      )
      .toBe(true);

    await page.getByRole('button', { name: '정답 보기', exact: true }).click();
    const good = page.getByRole('button', { name: /^좋음/ });
    await expect(good).toBeEnabled({ timeout: 10_000 });

    const hit = await good.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        top: `${top?.tagName ?? ''}.${String(top?.className ?? '')}`,
        clickable: top === element || (top !== null && element.contains(top))
      };
    });
    expect(hit.clickable, `rating button covered by ${hit.top}`).toBe(true);

    const reviewsBefore = await localReviewCount(page);
    await good.click({ timeout: 5_000 });
    await expect
      .poll(async () => localReviewCount(page), { timeout: 10_000 })
      .toBe(reviewsBefore + 1);
  });
}
