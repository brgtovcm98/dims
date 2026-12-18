/**
 * Media upload and download (I 5절 media, F 4절).
 *
 * Uploads stream to a temporary file while hashing and counting bytes, then
 * verify the sha256, sniff the MIME type from the leading bytes, and move the
 * file into `DATA_DIR/media/<2>/<sha256>` before inserting the row. File I/O
 * happens outside the DB transaction (AGENTS.md). Files are immutable and
 * addressed by sha256, so re-uploading the same content is idempotent.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { media } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import { drainStream } from '../../http/body.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';

export const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
export const MEDIA_CACHE_CONTROL = 'private, max-age=31536000, immutable';

export interface MediaContext extends ServiceContext {
  /** `DATA_DIR`; tests pass a temporary directory. */
  dataDir: string;
}

export interface StoredMedia {
  sha256: string;
  mime: string;
  size: number;
  /** False when the row (and file) already existed. */
  created: boolean;
}

const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end));
}

/** Detects the allowed media types from the file's leading bytes (D 4절). */
export function sniffMediaMime(head: Uint8Array): string | null {
  if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') {
    return 'image/png';
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return 'image/jpeg';
  }
  if (head.length >= 6) {
    const signature = ascii(head, 0, 6);
    if (signature === 'GIF87a' || signature === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (head.length >= 4 && ascii(head, 0, 4) === 'OggS') {
    return 'audio/ogg';
  }
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF') {
    const kind = ascii(head, 8, 12);
    if (kind === 'WEBP') return 'image/webp';
    if (kind === 'WAVE') return 'audio/wav';
  }
  if (head.length >= 12 && ascii(head, 4, 8) === 'ftyp') {
    return 'audio/mp4';
  }
  if (
    head.length >= 4 &&
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3
  ) {
    return 'audio/webm';
  }
  if (
    head.length >= 3 &&
    (ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0))
  ) {
    return 'audio/mpeg';
  }
  return null;
}

function mediaPath(dataDir: string, sha256: string): string {
  return join(dataDir, 'media', sha256.slice(0, 2), sha256);
}

async function writeTemp(
  path: string,
  body: ReadableStream<Uint8Array>
): Promise<{ size: number; sha256: string }> {
  const handle = await open(path, 'w');
  const hash = createHash('sha256');
  let size = 0;
  const reader = body.getReader();

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      size += value.byteLength;
      if (size > MEDIA_MAX_BYTES) {
        // Do not reader.cancel(): adapter-node's cancel destroys the request
        // socket before the 413 JSON response can be delivered.
        await drainStream(reader);
        throw new DomainError('payload_too_large', 'media file exceeds 20MB', {
          maxBytes: MEDIA_MAX_BYTES
        });
      }
      hash.update(value);
      await handle.write(value);
    }
  } finally {
    await handle.close();
  }

  return { size, sha256: hash.digest('hex') };
}

async function readHead(path: string, length = 32): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buffer = new Uint8Array(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.slice(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Stores one uploaded file. The request body is consumed exactly once; the
 * caller supplies the sha256 the device computed (F 4절).
 */
export async function storeMedia(
  ctx: MediaContext,
  input: { sha256: string; body: ReadableStream<Uint8Array>; originalFilename?: string }
): Promise<StoredMedia> {
  const requested = (input.sha256 ?? '').trim().toLowerCase();
  if (!SHA256_PATTERN.test(requested)) {
    throw new DomainError('invalid_input', 'sha256 must be 64 lowercase hex characters', {
      reason: 'invalid_sha256'
    });
  }

  const tmpDir = join(ctx.dataDir, 'media', 'tmp');
  const dest = mediaPath(ctx.dataDir, requested);
  await mkdir(tmpDir, { recursive: true });
  await mkdir(join(ctx.dataDir, 'media', requested.slice(0, 2)), { recursive: true });

  const temp = join(tmpDir, `${randomUUID()}.part`);
  let size = 0;
  try {
    const written = await writeTemp(temp, input.body);
    size = written.size;

    if (written.sha256 !== requested) {
      throw new DomainError(
        'invalid_input',
        'uploaded content does not match the requested sha256',
        {
          reason: 'sha256_mismatch',
          expected: requested,
          actual: written.sha256
        }
      );
    }

    const mime = sniffMediaMime(await readHead(temp));
    if (!mime) {
      throw new DomainError('unsupported_media_type', 'unsupported media type', {
        reason: 'unsupported_media_type'
      });
    }

    const existing = ctx.db.select().from(media).where(eq(media.sha256, requested)).get();
    if (existing && existing.deletedAt === null) {
      if (existsSync(dest)) {
        await rm(temp, { force: true });
        return { sha256: requested, mime: existing.mime, size: existing.size, created: false };
      }
      // Row survived but the immutable file is missing (crash/restore): put it back.
      try {
        await rename(temp, dest);
      } catch (error) {
        if (!existsSync(dest)) throw error;
        await rm(temp, { force: true });
      }
      return { sha256: requested, mime: existing.mime, size: existing.size, created: false };
    }

    let moved = false;
    try {
      await rename(temp, dest);
      moved = true;
    } catch (error) {
      // The immutable file may already exist from an earlier upload/crash.
      if (!existsSync(dest)) throw error;
      await rm(temp, { force: true });
    }

    const originalFilename = input.originalFilename ?? requested;
    try {
      ctx.db.transaction((tx) => {
        if (existing) {
          tx.update(media)
            .set({
              deletedAt: null,
              updatedAt: ctx.now,
              deviceId: ctx.deviceId ?? existing.deviceId,
              serverSeq: nextServerSeq(tx),
              originalFilename,
              mime,
              size
            })
            .where(eq(media.sha256, requested))
            .run();
        } else {
          tx.insert(media)
            .values({
              sha256: requested,
              createdAt: ctx.now,
              updatedAt: ctx.now,
              deletedAt: null,
              deviceId: ctx.deviceId ?? null,
              serverSeq: nextServerSeq(tx),
              originalFilename,
              mime,
              size
            })
            .run();
        }
      });
    } catch (error) {
      if (moved) {
        await rm(dest, { force: true });
      }
      throw error;
    }

    return { sha256: requested, mime, size, created: existing === undefined };
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export type ParsedRange = { start: number; end: number } | 'invalid' | null;

/** Single `bytes=` range parser for audio seeking; multiple ranges are ignored. */
export function parseRange(header: string | null | undefined, size: number): ParsedRange {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'invalid';

  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid';
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd === '' ? size - 1 : Number(rawEnd);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= size) {
    return 'invalid';
  }
  return { start, end: Math.min(end, size - 1) };
}

export interface OpenMediaResult {
  status: 200 | 206 | 416;
  headers: Record<string, string>;
  size: number;
  stream?: Readable;
}

/** Opens a stored media file with immutable cache headers and Range support. */
export async function openMedia(
  ctx: MediaContext,
  sha256: string,
  rangeHeader?: string | null
): Promise<OpenMediaResult> {
  if (!SHA256_PATTERN.test(sha256)) {
    throw new DomainError('not_found', 'media not found');
  }

  const row = ctx.db.select().from(media).where(eq(media.sha256, sha256)).get();
  if (!row || row.deletedAt !== null) {
    throw new DomainError('not_found', 'media not found');
  }

  const path = mediaPath(ctx.dataDir, sha256);
  let fileSize: number;
  try {
    fileSize = (await stat(path)).size;
  } catch {
    throw new DomainError('not_found', 'media file not found');
  }

  const headers: Record<string, string> = {
    'Cache-Control': MEDIA_CACHE_CONTROL,
    ETag: `"${sha256}"`,
    'Content-Type': row.mime,
    'Content-Disposition': `inline; filename="${sha256}"`,
    'Accept-Ranges': 'bytes'
  };

  const range = parseRange(rangeHeader, fileSize);
  if (range === 'invalid') {
    return {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${fileSize}`, 'Content-Length': '0' },
      size: fileSize
    };
  }

  if (range === null) {
    return {
      status: 200,
      headers: { ...headers, 'Content-Length': String(fileSize) },
      size: fileSize,
      stream: createReadStream(path)
    };
  }

  return {
    status: 206,
    headers: {
      ...headers,
      'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
      'Content-Length': String(range.end - range.start + 1)
    },
    size: fileSize,
    stream: createReadStream(path, { start: range.start, end: range.end })
  };
}
