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
  },
  {
    name: 'unclosed rgb() function token',
    css: `${ATTACK_CSS} .x { color: rgb(0`,
    theme: 'light'
  },
  {
    name: 'unclosed url() function token',
    css: `${ATTACK_CSS} .x { background: url(https://evil.example/x`,
    theme: 'light'
  },
  {
    name: 'unclosed quote in declaration',
    css: `${ATTACK_CSS} .x { content: "unclosed`,
    theme: 'dark'
  },
  {
    name: 'unclosed comment after rules',
    css: `${ATTACK_CSS} /* unclosed`,
    theme: 'light'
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

    const containment = await host.evaluate((element) => {
      const style = getComputedStyle(element);
      return { contain: style.contain, overflow: style.overflow };
    });
    expect(containment.contain).toContain('layout');
    expect(containment.contain).toContain('paint');
    expect(containment.overflow).toBe('hidden');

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

test('CSS URL sanitization blocks external resource requests', async ({ context }) => {
  const css = [
    '.escaped-url { background-image: u\\72l(https://evil.test/escaped-url.png); }',
    '.image-set { background-image: image-set("https://evil.test/image-set.png" 1x); }',
    '.webkit-image-set { background-image: -webkit-image-set("https://evil.test/webkit-image-set.png" 1x); }',
    '.css-image { background-image: image("https://evil.test/css-image.png"); }',
    '.cross-fade { background-image: cross-fade("https://evil.test/cross-fade.png" 50%, "https://evil.test/cross-fade2.png" 50%); }',
    '@media (min-width: 1px) { .media-url { background: \\75rl("https://evil.test/media-url.png"); } }',
    '.comment-split { background: u/**/rl(https://evil.test/comment-split.png); }',
    '.src { background-image: src("https://evil.test/src.png"); }',
    '.escaped-src { background-image: s\\72 c("https://evil.test/escaped-src.png"); }',
    '.comment-split-src { background-image: s/**/rc("https://evil.test/comment-split-src.png"); }',
    '.future { background-image: future-image("https://evil.test/future.png"); }',
    '.safe-string::after { content: "See (https://example.com)"; }',
    '@font-face { font-family: Evil; src: u\\72l("https://evil.test/font.woff2"); }',
    '@\\69mport "https://evil.test/imported.css";'
  ].join('\n');
  const attackClasses = [
    'escaped-url',
    'image-set',
    'webkit-image-set',
    'css-image',
    'cross-fade',
    'media-url',
    'comment-split',
    'src',
    'escaped-src',
    'comment-split-src',
    'future',
    'safe-string'
  ];
  const definition: NoteTypeDefinition = {
    ...attackDefinition(css),
    templates: [
      {
        id: 't1',
        name: 'URL 공격 템플릿',
        mode: 'html',
        front_html: `<div class="evil-front">${attackClasses
          .map((name) => `<div class="${name}">${name}</div>`)
          .join('')}{{front}}</div>`,
        back_html: '<div class="evil-back">{{back}}</div>'
      }
    ]
  };
  const custom = await seedCustomType({ name: unique('CSS URL type'), definition });
  const deckName = unique('CSS URL deck');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: custom.typeId,
    versionId: custom.versionId,
    definition,
    fields: { front: 'URL 공격 카드', back: '뒷면' }
  });

  const externalRequests: string[] = [];
  const onRequest = (request: { url(): string }) => {
    if (request.url().includes('evil.test')) externalRequests.push(request.url());
  };
  context.on('request', onRequest);

  try {
    const page = await openWithSession(context);
    await waitForHome(page);
    await waitForDeck(page, deckName);
    await page.getByRole('link', { name: deckName }).press('Enter');
    await expect(page).toHaveURL(/\/study\//);
    const host = page.locator('.card-host').first();
    await expect(host).toHaveAttribute('data-card-mode', 'html');
    await expect
      .poll(async () =>
        host.evaluate((element) => Boolean(element.shadowRoot?.querySelector('.card.front')))
      )
      .toBe(true);
    const safeStringContent = await host.evaluate((element) => {
      const safe = element.shadowRoot?.querySelector('.safe-string');
      return safe ? getComputedStyle(safe, '::after').content : '';
    });
    expect(safeStringContent).toContain('See (https://example.com)');
    // Negative assertion: observe that sanitized CSS issues no external request.
    await page.waitForTimeout(800);
    expect(externalRequests).toEqual([]);
  } finally {
    context.off('request', onRequest);
  }
});
