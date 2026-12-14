import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestDb,
  createTestStore,
  seedBuiltinData
} from '../../client/__fixtures__/testing.js';
import type { DimsDB } from '../../client/db/dexie.js';
import type { ClientStore } from '../../client/write/context.js';
import { attachEditorFile, mediaKindForMime } from './media.js';

const NOW = 1_700_000_000_000;

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW);
});

afterEach(async () => {
  await db.delete();
});

describe('mediaKindForMime', () => {
  it('accepts the D 4절 image and audio list and rejects SVG', () => {
    expect(mediaKindForMime('image/png')).toBe('image');
    expect(mediaKindForMime('audio/mpeg')).toBe('audio');
    expect(mediaKindForMime('image/svg+xml')).toBeNull();
    expect(mediaKindForMime('application/pdf')).toBeNull();
  });
});

describe('attachEditorFile', () => {
  it('hashes and stores an allowed file in media_cache before upload', async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'pixel.png', {
      type: 'image/png'
    });
    const attached = await attachEditorFile(store, file);

    expect(attached.kind).toBe('image');
    expect(attached.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(attached.size).toBe(4);
    const row = await db.media_cache.get(attached.sha256);
    expect(row).toMatchObject({ mime: 'image/png', size: 4, uploaded: 0 });
  });

  it('rejects unsupported types before writing', async () => {
    const file = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    await expect(attachEditorFile(store, file)).rejects.toThrow('지원하지 않는 파일 형식');
    expect(await db.media_cache.count()).toBe(0);
  });

  it('rejects files over 20MB', async () => {
    const big = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'big.png', {
      type: 'image/png'
    });
    await expect(attachEditorFile(store, big)).rejects.toThrow('20MB');
    expect(await db.media_cache.count()).toBe(0);
  });
});
