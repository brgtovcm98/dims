import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { media } from '../../src/lib/server/db/schema.js';
import { nextServerSeq } from '../../src/lib/server/db/seq.js';
import {
  BASE_URL,
  DATA_DIR,
  TEST_PASSWORD,
  goOffline,
  openWithSession,
  seedDeck,
  seedNote,
  unique,
  waitForDeck,
  waitForHome,
  withDb
} from './helpers';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1cAAAAASUVORK5CYII=',
  'base64'
);

function makeWav(tag: string): Buffer {
  const dataSize = 64;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(8000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < dataSize; index += 1) {
    buffer[44 + index] = (tag.charCodeAt(index % tag.length) + index) & 0xff;
  }
  return buffer;
}

async function seedMediaFile(
  bytes: Buffer,
  mime: string,
  originalFilename: string
): Promise<string> {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const destination = join(DATA_DIR, 'media', sha.slice(0, 2), sha);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes);
  await withDb((db) => {
    db.transaction(
      (tx) => {
        const existing = tx.select().from(media).where(eq(media.sha256, sha)).get();
        if (existing) return;
        const now = Date.now();
        tx.insert(media)
          .values({
            sha256: sha,
            originalFilename,
            mime,
            size: bytes.length,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            deviceId: null,
            serverSeq: nextServerSeq(tx)
          })
          .run();
      },
      { behavior: 'immediate' }
    );
  });
  return sha;
}

async function mediaCacheHas(page: Page, sha: string): Promise<boolean> {
  return page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction('media_cache', 'readonly');
        const request = tx.objectStore('media_cache').get(key);
        request.onsuccess = () => resolve(Boolean(request.result));
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, sha);
}

test('login and MCP token success responses send Cache-Control: no-store', async ({
  browser,
  context
}) => {
  const anonymous = await browser.newContext({ baseURL: BASE_URL });
  try {
    const login = await anonymous.request.post('/api/v1/auth/login', {
      data: { password: TEST_PASSWORD }
    });
    expect(login.status()).toBe(200);
    expect(login.headers()['cache-control']).toBe('no-store');
  } finally {
    await anonymous.close();
  }

  const page = await openWithSession(context);
  await waitForHome(page);
  const token = await page.request.post('/api/v1/mcp-tokens', {
    data: { name: unique('Hardening token'), scopes: ['read'] }
  });
  expect(token.status()).toBe(201);
  expect(token.headers()['cache-control']).toBe('no-store');
  const body = (await token.json()) as { token?: unknown };
  expect(typeof body.token).toBe('string');
});

test('media downloads keep inline fixed filename, range 206, 304 headers, card display and offline cache', async ({
  browser,
  context
}) => {
  const imageBytes = Buffer.concat([ONE_PIXEL_PNG, Buffer.from(unique('png-tail'))]);
  const audioBytes = makeWav(unique('wav'));
  const imageSha = await seedMediaFile(imageBytes, 'image/png', 'pixel.png');
  const audioSha = await seedMediaFile(audioBytes, 'audio/wav', 'sound.wav');

  const deckName = unique('Media deck');
  const deckId = await seedDeck({ name: deckName });
  await seedNote({
    deckId,
    notetype: 'basic',
    fields: {
      front: `![픽셀](/media/${imageSha})\n\n[sound:${audioSha}]`,
      back: '미디어 뒷면'
    }
  });

  const page = await openWithSession(context);
  await waitForHome(page);
  await waitForDeck(page, deckName);

  const full = await page.request.get(`/media/${imageSha}`);
  expect(full.status()).toBe(200);
  expect(full.headers()['content-type']).toBe('image/png');
  expect(full.headers()['x-content-type-options']).toBe('nosniff');
  expect(full.headers()['content-disposition']).toBe(`inline; filename="${imageSha}"`);
  expect(Buffer.from(await full.body())).toEqual(imageBytes);

  const etag = full.headers()['etag'];
  expect(etag).toBe(`"${imageSha}"`);
  const revalidated = await page.request.get(`/media/${imageSha}`, {
    headers: { 'If-None-Match': etag! }
  });
  expect(revalidated.status()).toBe(304);
  expect(revalidated.headers()['etag']).toBe(etag);
  expect(revalidated.headers()['cache-control']).toBe('private, max-age=31536000, immutable');
  expect(revalidated.headers()['x-content-type-options']).toBe('nosniff');
  expect(revalidated.headers()['referrer-policy']).toBe('same-origin');
  expect(revalidated.headers()['content-security-policy']).toBeUndefined();
  expect(await revalidated.body()).toHaveLength(0);

  const anonymous = await browser.newContext({ baseURL: BASE_URL });
  try {
    const unauthorized = await anonymous.request.get(`/media/${imageSha}`, {
      headers: { 'If-None-Match': etag! }
    });
    expect(unauthorized.status()).toBe(401);
    expect(unauthorized.headers()['x-content-type-options']).toBe('nosniff');
    expect(unauthorized.headers()['referrer-policy']).toBe('same-origin');
  } finally {
    await anonymous.close();
  }

  const range = await page.request.get(`/media/${audioSha}`, {
    headers: { Range: 'bytes=0-3' }
  });
  expect(range.status()).toBe(206);
  expect(range.headers()['content-type']).toBe('audio/wav');
  expect(range.headers()['content-disposition']).toBe(`inline; filename="${audioSha}"`);
  expect(range.headers()['content-range']).toBe(`bytes 0-3/${audioBytes.length}`);
  expect(range.headers()['content-length']).toBe('4');
  expect(Buffer.from(await range.body())).toEqual(audioBytes.subarray(0, 4));

  try {
    await page.getByRole('link', { name: deckName }).press('Enter');
    await expect(page).toHaveURL(/\/study\//);
    const host = page.locator('.card-host').first();
    await expect(host.locator('img')).toHaveCount(1);
    await expect(host.locator('audio')).toHaveCount(1);
    const image = host.locator('img').first();
    await expect
      .poll(
        async () => image.evaluate((element) => (element as HTMLImageElement).naturalWidth > 0),
        { timeout: 10_000 }
      )
      .toBe(true);
    const onlineAudio = host.locator('audio').first();
    await expect
      .poll(async () => onlineAudio.getAttribute('src'), { timeout: 10_000 })
      // 미디어 캐시가 준비되면 앱이 /media 주소를 blob: 주소로 바꾸므로 둘 다 허용한다.
      .toMatch(new RegExp(`^(/media/${audioSha}|blob:)`));
    await expect
      .poll(
        async () => onlineAudio.evaluate((element) => (element as HTMLAudioElement).readyState),
        { timeout: 10_000 }
      )
      .toBeGreaterThan(0);

    await expect.poll(async () => mediaCacheHas(page, imageSha), { timeout: 10_000 }).toBe(true);
    await expect.poll(async () => mediaCacheHas(page, audioSha), { timeout: 10_000 }).toBe(true);

    await page.getByRole('button', { name: '나가기' }).click();
    await waitForHome(page);
    await goOffline(context, page);

    await page.getByRole('link', { name: deckName }).press('Enter');
    await expect(page).toHaveURL(/\/study\//);
    const offlineHost = page.locator('.card-host').first();
    const offlineImage = offlineHost.locator('img').first();
    const offlineAudio = offlineHost.locator('audio').first();
    await expect
      .poll(async () => offlineImage.getAttribute('src'), { timeout: 10_000 })
      .toMatch(/^blob:/);
    await expect
      .poll(
        async () =>
          offlineImage.evaluate((element) => (element as HTMLImageElement).naturalWidth > 0),
        { timeout: 10_000 }
      )
      .toBe(true);
    await expect
      .poll(async () => offlineAudio.getAttribute('src'), { timeout: 10_000 })
      .toMatch(/^blob:/);
  } finally {
    await context.setOffline(false);
  }
});
