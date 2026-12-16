/**
 * Deterministic 50k-card synthetic dataset for performance measurements.
 *
 * Only ever writes into a caller-provided temporary DATA_DIR. Never touches
 * production data. Definitions are documented in docs/A 8절.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { openDatabase, type OpenedDatabase } from '../../src/lib/server/db/client.js';
import { seedInitialData } from '../../src/lib/server/db/seed.js';
import { dayStart } from '../../src/lib/core/time/day.js';

export const DATASET = {
  decks: 20,
  groups: ['Group A', 'Group B', 'Group C'],
  basicNotes: 40_000,
  reversedNotes: 5_000,
  activeNotes: 45_000,
  activeCards: 50_000,
  tags: 200,
  reviewLogs: 100_000,
  dueReviewsToday: 2_000,
  tombstoneNotes: 500,
  media: 3,
  searchWord: 'mitochondria',
  tagFilter: 'tag-042',
  statusFilter: 'draft'
} as const;

const CARD_NAMESPACE = 'c2f1a3b4-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const DAY_MS = 86_400_000;

export interface SeedResult {
  dataDir: string;
  dbPath: string;
  anchor: number;
  deckIds: string[];
  dueDeckId: string;
  dueGroupName: string;
  searchWord: string;
  tagFilter: string;
  statusFilter: string;
}

export function createPerfTempDir(prefix = 'dims-perf-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removePerfTempDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/** Safe default anchor: today's 4:00 UTC day start plus 12 hours. */
export function defaultPerfAnchor(now = Date.now()): number {
  return dayStart(now, 'UTC', 4) + 12 * 60 * 60 * 1000;
}

function noteId(index: number): string {
  return `01900000-0000-7000-8000-${index.toString(16).padStart(12, '0')}`;
}

function deckId(index: number): string {
  return `01900000-0000-7000-9000-${index.toString(16).padStart(12, '0')}`;
}

function mediaSha(index: number): string {
  return createHash('sha256').update(`dims-perf-media-${index}`).digest('hex');
}

function uuid5(name: string): string {
  const ns = Buffer.from(CARD_NAMESPACE.replaceAll('-', ''), 'hex');
  const digest = createHash('sha1').update(ns).update(name, 'utf8').digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function syntheticFront(index: number): string {
  const words = [
    'cell structure',
    'energy pathway',
    'memory formation',
    'language pattern',
    'chemical reaction',
    'astronomy note'
  ];
  const word = index % 30 === 0 ? 'mitochondria' : words[index % words.length]!;
  return `Perf note ${index}: ${word} study concept ${index % 1000}`;
}

function syntheticBack(index: number): string {
  return `Synthetic answer ${index} — **${index % 97}** concise explanation for spaced repetition.`;
}

/**
 * Seeds the full dataset into `<dataDir>/srs.db` using batched prepared
 * statements inside one transaction. Existing files in `dataDir` are only
 * written if the database is new; callers pass a fresh temp directory.
 */
export function seedDataset(options: { dataDir: string; anchor?: number }): SeedResult {
  const dataDir = resolve(options.dataDir);
  mkdirSync(dataDir, { recursive: true });
  const dbPath = join(dataDir, 'srs.db');
  if (existsSync(dbPath)) {
    throw new Error(`refusing to seed into existing database: ${dbPath}`);
  }
  const anchor = options.anchor ?? defaultPerfAnchor();
  const opened: OpenedDatabase = openDatabase(dbPath);
  try {
    migrate(opened.db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    seedInitialData(opened, anchor);
    const sqlite = opened.sqlite;
    const state = sqlite
      .prepare('SELECT last_seq FROM server_sync_state WHERE id = ?')
      .get('singleton') as {
      last_seq: number;
    };
    let seq = state.last_seq;
    const nextSeq = () => {
      seq += 1;
      return seq;
    };

    sqlite
      .prepare(
        `UPDATE settings SET timezone = 'UTC', day_start_hour = 4, enable_fuzz = 0,
           new_per_day = 20, reviews_per_day = 200, updated_at = ? WHERE id = 'singleton'`
      )
      .run(anchor);

    const insertDeck = sqlite.prepare(
      `INSERT INTO deck (id, created_at, updated_at, deleted_at, device_id, server_seq,
         group_name, name, description) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, '')`
    );
    const insertMedia = sqlite.prepare(
      `INSERT INTO media (sha256, created_at, updated_at, deleted_at, device_id, server_seq,
         original_filename, mime, size) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)`
    );
    const insertNote = sqlite.prepare(
      `INSERT INTO note (id, created_at, updated_at, deleted_at, device_id, server_seq,
         deck_id, notetype, version_id, fields, sort_text, checksum, status, source, source_ref)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'ui', NULL)`
    );
    const insertCard = sqlite.prepare(
      `INSERT INTO card (id, created_at, updated_at, deleted_at, device_id, server_seq,
         note_id, template_id, card_ord, deck_id, state, due_at, stability, stability_fast,
         difficulty, step, reps, lapses, last_review_at, suspended, buried_until, model_version)
       VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FSRS-7')`
    );
    const insertTag = sqlite.prepare(
      `INSERT INTO note_tag (note_id, tag, created_at, updated_at, deleted_at, device_id, server_seq)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`
    );
    const insertReview = sqlite.prepare(
      `INSERT INTO review_log (id, card_id, kind, rating, review_time, state_before, due_before,
         last_review_before, stability_before, stability_fast_before, difficulty_before,
         step_before, reps_before, lapses_before, duration_ms, device_id, device_seq, server_seq,
         server_received_at, model_version, weights_version, buried_card_ids)
       VALUES (?, ?, 'review', ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, 'perf-seed-device', ?, ?, ?, 'FSRS-7', 1, '[]')`
    );
    const insertFts = sqlite.prepare('INSERT INTO note_fts (note_id, body) VALUES (?, ?)');

    const deckIds: string[] = [];
    const mediaShas: string[] = [];
    const cardIds: string[] = [];

    sqlite.transaction(() => {
      for (let index = 0; index < DATASET.decks; index += 1) {
        const id = deckId(index);
        deckIds.push(id);
        const groupName = index < 18 ? DATASET.groups[Math.floor(index / 6)]! : null;
        const createdAt = anchor - 60 * DAY_MS;
        insertDeck.run(
          id,
          createdAt,
          createdAt,
          nextSeq(),
          groupName,
          `Deck ${String(index + 1).padStart(2, '0')}`
        );
      }

      const mediaDir = join(dataDir, 'media');
      mkdirSync(mediaDir, { recursive: true });
      const mediaBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );
      for (let index = 0; index < DATASET.media; index += 1) {
        const sha = mediaSha(index);
        mediaShas.push(sha);
        // The server stores media at media/<first 2 hex>/<sha256> (service/media).
        const shardDir = join(mediaDir, sha.slice(0, 2));
        mkdirSync(shardDir, { recursive: true });
        writeFileSync(join(shardDir, sha), mediaBytes);
        insertMedia.run(
          sha,
          anchor - 40 * DAY_MS,
          anchor - 40 * DAY_MS,
          nextSeq(),
          `synthetic-${index}.png`,
          'image/png',
          mediaBytes.length
        );
      }

      let cardCounter = 0;
      const totalNotes = DATASET.basicNotes + DATASET.reversedNotes;
      for (let index = 0; index < totalNotes; index += 1) {
        const id = noteId(index);
        const reversed = index >= DATASET.basicNotes;
        const notetype = reversed ? 'reversed' : 'basic';
        const versionId = `${notetype}@1`;
        const deck = deckIds[index % deckIds.length]!;
        const front = syntheticFront(index);
        let back = syntheticBack(index);
        if (index % 2250 === 7) {
          back += `\n\n![synthetic](/media/${mediaShas[index % mediaShas.length]})`;
        }
        const fields = reversed
          ? { front, back, memo: `memo ${index % 13}` }
          : { front, back, memo: `memo ${index % 17}` };
        const status =
          index % 300 === 0 ? 'pending_delete' : index % 200 === 0 ? 'draft' : 'active';
        const createdAt = anchor - (40 + (index % 20)) * DAY_MS;
        const updatedAt = createdAt + (index % 7) * 3_600_000;
        const sortText = front;
        const checksumValue = Number.parseInt(
          createHash('sha256').update(front).digest('hex').slice(0, 8),
          16
        );
        insertNote.run(
          id,
          createdAt,
          updatedAt,
          null,
          nextSeq(),
          deck,
          notetype,
          versionId,
          JSON.stringify(fields),
          sortText,
          checksumValue,
          status
        );
        insertFts.run(id, `${front}\n${back}\n${fields.memo}`);

        const tagCount = index % 4;
        const seenTags = new Set<string>();
        for (let tagIndex = 0; tagIndex < tagCount; tagIndex += 1) {
          const number = ((index * 7 + tagIndex * 13) % DATASET.tags) + 1;
          const tag = `tag-${String(number).padStart(3, '0')}`;
          if (seenTags.has(tag)) continue;
          seenTags.add(tag);
          insertTag.run(id, tag, createdAt, updatedAt, null, nextSeq());
        }

        const ordinals = reversed ? [0, 1] : [0];
        for (const ord of ordinals) {
          const cid = uuid5(`${id}:${ord}`);
          cardIds.push(cid);
          const c = cardCounter;
          cardCounter += 1;
          let state: number;
          let dueAt: number;
          let stability: number | null = null;
          let stabilityFast: number | null = null;
          let difficulty: number | null = null;
          let step = 0;
          let reps = 0;
          let lastReviewAt: number | null = null;
          let suspended = 0;
          let buriedUntil: number | null = null;

          if (c % 25 === 0) {
            state = 2;
            dueAt = anchor - 3_600_000 + (c % 120) * 60_000;
            stability = 8 + (c % 40);
            stabilityFast = stability * 0.9;
            difficulty = 5 + (c % 5);
            reps = 4 + (c % 10);
            lastReviewAt = anchor - (7 + (c % 20)) * DAY_MS;
          } else {
            const bucket = c % 100;
            if (bucket < 24) {
              state = 0;
              dueAt = anchor - 60 * DAY_MS;
            } else if (bucket < 30) {
              state = 1;
              dueAt = anchor - 1_800_000 + (c % 20) * 60_000;
              step = 0;
              reps = 1;
              lastReviewAt = anchor - 3_600_000;
            } else if (bucket < 34) {
              state = 3;
              dueAt = anchor - 600_000 + (c % 10) * 60_000;
              step = 0;
              reps = 3;
              lastReviewAt = anchor - 7_200_000;
            } else if (bucket === 34) {
              state = c % 2 === 0 ? 0 : 2;
              dueAt = state === 0 ? anchor - 60 * DAY_MS : anchor + 5 * DAY_MS;
              suspended = 1;
            } else if (bucket === 35) {
              state = 2;
              dueAt = anchor - DAY_MS;
              buriedUntil = anchor + DAY_MS;
              stability = 12;
              stabilityFast = 11;
              difficulty = 6;
              reps = 5;
            } else {
              state = 2;
              dueAt = anchor + (1 + (c % 30)) * DAY_MS + (c % 24) * 3_600_000;
              stability = 5 + (c % 60);
              stabilityFast = stability * 0.92;
              difficulty = 4.5 + (c % 6);
              reps = 2 + (c % 20);
              lastReviewAt = anchor - (2 + (c % 25)) * DAY_MS;
            }
          }
          let lapses = state === 2 || state === 3 ? (c % 7 === 0 ? 9 : c % 4) : 0;
          if (state === 3) lapses = Math.max(1, lapses);
          if (status !== 'active') {
            suspended = 1;
          }
          if (state === 0 && lastReviewAt === null) {
            dueAt = anchor;
          }
          insertCard.run(
            cid,
            createdAt,
            updatedAt,
            null,
            nextSeq(),
            id,
            ord,
            deck,
            state,
            dueAt,
            stability,
            stabilityFast,
            difficulty,
            step,
            reps,
            lapses,
            lastReviewAt,
            suspended,
            buriedUntil
          );
        }
      }

      // 500 old tombstones (>30 days) for purge measurements.
      for (let index = 0; index < DATASET.tombstoneNotes; index += 1) {
        const id = noteId(1_000_000 + index);
        const cid = uuid5(`${id}:0`);
        const deck = deckIds[index % deckIds.length]!;
        const deletedAt = anchor - 40 * DAY_MS;
        const createdAt = anchor - 90 * DAY_MS;
        const fields = { front: `Deleted note ${index}`, back: 'old', memo: '' };
        insertNote.run(
          id,
          createdAt,
          deletedAt,
          deletedAt,
          nextSeq(),
          deck,
          'basic',
          'basic@1',
          JSON.stringify(fields),
          fields.front,
          1,
          'active'
        );
        insertCard.run(
          cid,
          createdAt,
          deletedAt,
          deletedAt,
          nextSeq(),
          id,
          0,
          deck,
          0,
          anchor - 90 * DAY_MS,
          null,
          null,
          null,
          0,
          0,
          0,
          null,
          0,
          null
        );
        insertTag.run(id, 'tag-001', createdAt, deletedAt, deletedAt, nextSeq());
      }

      // 100k review logs over the last 30 days (none today, so daily limits start full).
      const todayStart = dayStart(anchor, 'UTC', 4);
      for (let index = 0; index < DATASET.reviewLogs; index += 1) {
        const cardId = cardIds[(index * 37) % cardIds.length]!;
        const daysAgo = 1 + (index % 29);
        const reviewTime = todayStart - daysAgo * DAY_MS + (index % 86_400) * 1000;
        const rating = index % 9 === 0 ? 1 : index % 5 === 0 ? 2 : 3;
        const stateBefore = index % 3 === 0 ? 0 : 2;
        const deviceSeq = index + 1;
        const serverSeq = nextSeq();
        const id = `01910000-0000-7000-a000-${index.toString(16).padStart(12, '0')}`;
        insertReview.run(
          id,
          cardId,
          rating,
          reviewTime,
          stateBefore,
          reviewTime,
          index % 20,
          index % 15,
          500 + (index % 4000),
          deviceSeq,
          serverSeq,
          reviewTime + 250
        );
      }

      sqlite
        .prepare('UPDATE server_sync_state SET last_seq = ? WHERE id = ?')
        .run(seq, 'singleton');
    })();

    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    const dueDeckId = deckIds[0]!;
    return {
      dataDir,
      dbPath,
      anchor,
      deckIds,
      dueDeckId,
      dueGroupName: DATASET.groups[0]!,
      searchWord: DATASET.searchWord,
      tagFilter: DATASET.tagFilter,
      statusFilter: DATASET.statusFilter
    };
  } finally {
    opened.sqlite.close();
  }
}

/** Creates a temp DATA_DIR and seeds it. */
export function createSeededTempDataset(
  options: { anchor?: number; prefix?: string } = {}
): SeedResult {
  const dataDir = createPerfTempDir(options.prefix ?? 'dims-perf-');
  try {
    return seedDataset({ dataDir, anchor: options.anchor });
  } catch (error) {
    removePerfTempDir(dataDir);
    throw error;
  }
}
