import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { media } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import {
  MEDIA_CACHE_CONTROL,
  MEDIA_MAX_BYTES,
  openMedia,
  parseRange,
  sniffMediaMime,
  storeMedia,
  type MediaContext
} from './index.js';

const NOW = 1_700_000_100_000;
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
]);

let current: TestDatabase;
let ctx: MediaContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  ctx = {
    db: current.db,
    now: NOW,
    actor: 'sync',
    deviceId: 'device-a',
    dataDir: join(current.dir, 'data')
  };
});

afterEach(() => {
  current.cleanup();
});

function shaOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  });
}

async function bodyOf(stream: NodeJS.ReadableStream | undefined): Promise<Buffer> {
  if (!stream) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

describe('sniffMediaMime', () => {
  it('detects the allowed formats and rejects SVG', () => {
    expect(sniffMediaMime(PNG)).toBe('image/png');
    expect(sniffMediaMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMediaMime(Buffer.from('GIF89a...'))).toBe('image/gif');
    expect(sniffMediaMime(Buffer.from('RIFF0000WEBP'))).toBe('image/webp');
    expect(sniffMediaMime(Buffer.from('RIFF0000WAVE'))).toBe('audio/wav');
    expect(sniffMediaMime(Buffer.from('OggS....'))).toBe('audio/ogg');
    expect(sniffMediaMime(Buffer.from('0000ftypM4A '))).toBe('audio/mp4');
    expect(sniffMediaMime(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe('audio/webm');
    expect(sniffMediaMime(Buffer.from('ID3....'))).toBe('audio/mpeg');
    expect(sniffMediaMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
  });
});

describe('storeMedia', () => {
  it('stores the file once and is idempotent across devices', async () => {
    const sha = shaOf(PNG);
    const first = await storeMedia(ctx, {
      sha256: sha,
      body: streamOf(PNG),
      originalFilename: 'pixel.png'
    });
    expect(first).toMatchObject({
      sha256: sha,
      mime: 'image/png',
      size: PNG.length,
      created: true
    });

    const second = await storeMedia(
      { ...ctx, deviceId: 'device-b' },
      { sha256: sha, body: streamOf(PNG) }
    );
    expect(second.created).toBe(false);
    expect(current.db.select().from(media).all()).toHaveLength(1);
    expect(existsSync(join(ctx.dataDir, 'media', sha.slice(0, 2), sha))).toBe(true);
  });

  it('rejects a hash mismatch and removes the temp file', async () => {
    await expect(
      storeMedia(ctx, { sha256: 'a'.repeat(64), body: streamOf(PNG) })
    ).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'sha256_mismatch' } });
    expect(current.db.select().from(media).all()).toHaveLength(0);
    expect(await readdir(join(ctx.dataDir, 'media', 'tmp'))).toEqual([]);
  });

  it('rejects files over 20MB', async () => {
    const big = Buffer.alloc(MEDIA_MAX_BYTES + 1);
    PNG.copy(big, 0);
    await expect(
      storeMedia(ctx, { sha256: shaOf(big), body: streamOf(big) })
    ).rejects.toMatchObject({ code: 'payload_too_large' });
    expect(current.db.select().from(media).all()).toHaveLength(0);
  });

  it('rejects a malformed sha256 and reports malformed or missing files as not found', async () => {
    await expect(
      storeMedia(ctx, { sha256: 'not-a-sha', body: streamOf(PNG) })
    ).rejects.toMatchObject({ code: 'invalid_input', details: { reason: 'invalid_sha256' } });
    await expect(openMedia(ctx, 'not-a-sha')).rejects.toMatchObject({ code: 'not_found' });

    const sha = shaOf(PNG);
    await storeMedia(ctx, { sha256: sha, body: streamOf(PNG) });
    rmSync(join(ctx.dataDir, 'media', sha.slice(0, 2), sha));
    await expect(openMedia(ctx, sha)).rejects.toMatchObject({
      code: 'not_found',
      message: 'media file not found'
    });
  });

  it('rejects unsupported content and SVG', async () => {
    const text = Buffer.from('hello world');
    await expect(
      storeMedia(ctx, { sha256: shaOf(text), body: streamOf(text) })
    ).rejects.toMatchObject({ code: 'unsupported_media_type' });

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    await expect(
      storeMedia(ctx, { sha256: shaOf(svg), body: streamOf(svg) })
    ).rejects.toMatchObject({ code: 'unsupported_media_type' });
  });
});

describe('openMedia', () => {
  it('serves immutable headers and the full body', async () => {
    const sha = shaOf(PNG);
    await storeMedia(ctx, { sha256: sha, body: streamOf(PNG) });

    const result = await openMedia(ctx, sha);
    expect(result.status).toBe(200);
    expect(result.headers['ETag']).toBe(`"${sha}"`);
    expect(result.headers['Cache-Control']).toBe(MEDIA_CACHE_CONTROL);
    expect(result.headers['Content-Type']).toBe('image/png');
    expect(result.headers['Content-Disposition']).toBe(`inline; filename="${sha}"`);
    expect(await bodyOf(result.stream)).toEqual(PNG);
  });

  it('supports byte ranges for audio seeking', async () => {
    const sha = shaOf(PNG);
    await storeMedia(ctx, { sha256: sha, body: streamOf(PNG) });

    const first = await openMedia(ctx, sha, 'bytes=0-3');
    expect(first.status).toBe(206);
    expect(first.headers['Content-Range']).toBe(`bytes 0-3/${PNG.length}`);
    expect(first.headers['Content-Length']).toBe('4');
    expect(first.headers['Content-Disposition']).toBe(`inline; filename="${sha}"`);
    expect(await bodyOf(first.stream)).toEqual(PNG.subarray(0, 4));

    const suffix = await openMedia(ctx, sha, 'bytes=-4');
    expect(suffix.status).toBe(206);
    expect(await bodyOf(suffix.stream)).toEqual(PNG.subarray(PNG.length - 4));

    const openEnded = await openMedia(ctx, sha, 'bytes=4-');
    expect(openEnded.status).toBe(206);
    expect(await bodyOf(openEnded.stream)).toEqual(PNG.subarray(4));
  });

  it('returns 416 for invalid ranges', async () => {
    const sha = shaOf(PNG);
    await storeMedia(ctx, { sha256: sha, body: streamOf(PNG) });

    const result = await openMedia(ctx, sha, `bytes=${PNG.length}-`);
    expect(result.status).toBe(416);
    expect(result.headers['Content-Range']).toBe(`bytes */${PNG.length}`);
    expect(result.headers['Content-Disposition']).toBe(`inline; filename="${sha}"`);
    expect(result.stream).toBeUndefined();
  });

  it('reports missing and deleted media as not found', async () => {
    await expect(openMedia(ctx, 'b'.repeat(64))).rejects.toMatchObject({ code: 'not_found' });

    const sha = shaOf(PNG);
    await storeMedia(ctx, { sha256: sha, body: streamOf(PNG) });
    current.db.update(media).set({ deletedAt: NOW }).where(eq(media.sha256, sha)).run();
    await expect(openMedia(ctx, sha)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('parseRange', () => {
  it('parses single ranges and rejects malformed ones', () => {
    expect(parseRange(null, 10)).toBeNull();
    expect(parseRange('bytes=2-5', 10)).toEqual({ start: 2, end: 5 });
    expect(parseRange('bytes=2-', 10)).toEqual({ start: 2, end: 9 });
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=0-1,3-4', 10)).toBe('invalid');
    expect(parseRange('items=0-1', 10)).toBe('invalid');
    expect(parseRange('bytes=9-4', 10)).toBe('invalid');
    expect(parseRange('bytes=10-', 10)).toBe('invalid');
  });
});
