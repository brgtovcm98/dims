import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseCsvRows } from '../../../core/import/index.js';
import type { ImportOptions } from '../../../shared/schema/import.js';
import {
  IMPORT_FILENAME_MAX_LENGTH,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  SYNC_PROTOCOL
} from '../../../shared/limits.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import {
  card,
  device,
  importJob,
  note,
  noteTag,
  noteType,
  serverSyncState
} from '../../db/schema.js';
import { SERVER_SYNC_STATE_ID } from '../../db/seq.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { pushNoteType } from '../sync/testing.js';
import { pullSync } from '../sync/index.js';
import { errorCsv, preview, run, upload, type ImportContext } from './index.js';

const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const FIXTURES = resolve(process.cwd(), 'tests/fixtures/import');

let current: TestDatabase;
let ctx: ImportContext;

function bytesOf(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(FIXTURES, name)));
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      const half = Math.max(1, Math.floor(bytes.length / 2));
      controller.enqueue(bytes.slice(0, half));
      controller.enqueue(bytes.slice(half));
      controller.close();
    }
  });
}

function basicOptions(overrides: Partial<ImportOptions> = {}): ImportOptions {
  return {
    delimiter: 'auto',
    has_header: true,
    notetype_id: 'basic',
    version_id: 'basic@1',
    deck_id: 'deck-1',
    tags: [],
    mapping: [
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' }
    ],
    duplicate: 'skip',
    ...overrides
  };
}

const customDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
    { id: 'example', name: '예문', kind: 'markdown', required: false }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'body' }],
      back: [{ field_id: 'meaning', style: 'body' }]
    }
  ],
  css: ''
};

async function createCustomType(versionId = 'custom-1@v1', updatedAt = NOW): Promise<void> {
  const result = await pushNoteType(current, {
    id: 'custom-1',
    name: 'Japanese',
    versionId,
    definition: customDefinition,
    createdAt: NOW,
    updatedAt,
    now: ctx.now
  });
  if (result.status !== 'applied') {
    throw new Error(`failed to create test note type: ${JSON.stringify(result)}`);
  }
}

async function expectDomainError(
  fn: () => unknown | Promise<unknown>,
  expected: { code: string; status?: number; details?: Record<string, unknown> }
): Promise<void> {
  let thrown: unknown;
  try {
    await fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toMatchObject(expected);
}

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  const base: ServiceContext = {
    db: current.db,
    now: NOW,
    actor: 'ui',
    deviceId: 'device-a'
  };
  ctx = { ...base, dataDir: join(current.dir, 'data') };
  createDeck(ctx, { id: 'deck-1', name: 'Import deck' });
});

afterEach(() => {
  current.cleanup();
});

describe('service/import upload → preview → run', () => {
  it('uploads, previews, runs and exposes imported rows in the next pull', async () => {
    const bytes = bytesOf('basic-bom.csv');
    const uploaded = await upload(ctx, {
      body: streamOf(bytes),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });

    expect(uploaded).toMatchObject({
      filename: 'basic-bom.csv',
      delimiter: 'comma',
      has_header: true,
      row_count: 2,
      notetype_id: 'basic',
      version_id: 'basic@1'
    });
    expect(uploaded.columns).toEqual([
      { index: 0, header: 'front' },
      { index: 1, header: 'back' },
      { index: 2, header: 'tag' }
    ]);
    expect(uploaded.sample_rows).toEqual([
      ['りんご', 'apple', 'fruit, food'],
      ['Question, one?', 'Line one\nLine two', 'jp']
    ]);
    expect(uploaded.suggested_mapping).toEqual([
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' }
    ]);

    const storedPath = join(ctx.dataDir, 'imports', `${uploaded.id}.csv`);
    expect(existsSync(storedPath)).toBe(true);
    expect(new Uint8Array(readFileSync(storedPath))).toEqual(bytes);

    const job = current.db.select().from(importJob).where(eq(importJob.id, uploaded.id)).get();
    expect(job?.status).toBe('previewed');

    const options = basicOptions({
      tags: ['Common'],
      mapping: uploaded.suggested_mapping
    });
    const previewed = await preview(ctx, uploaded.id, options);
    expect(previewed).toMatchObject({
      id: uploaded.id,
      delimiter: 'comma',
      has_header: true,
      row_count: 2,
      columns: uploaded.columns,
      sample_rows: uploaded.sample_rows,
      version_id: 'basic@1'
    });
    expect(previewed.rows).toHaveLength(2);
    expect(previewed.rows[0]).toMatchObject({
      row_number: 2,
      action: 'add',
      cards: 1,
      fields: { front: 'りんご', back: 'apple', memo: '' },
      tags: ['common', 'fruit', 'food'],
      warnings: [],
      errors: []
    });
    expect(previewed.rows[1]).toMatchObject({
      row_number: 3,
      action: 'add',
      cards: 1,
      fields: { front: 'Question, one?', back: 'Line one\nLine two', memo: '' },
      tags: ['common', 'jp']
    });
    expect(previewed.totals).toEqual({
      notes_to_add: 2,
      cards_to_create: 2,
      skipped: 0,
      errors: 0,
      warnings: 0
    });

    const previewedJob = current.db
      .select()
      .from(importJob)
      .where(eq(importJob.id, uploaded.id))
      .get();
    expect(previewedJob?.status).toBe('previewed');
    expect(previewedJob?.options).toMatchObject({ notetype_id: 'basic', deck_id: 'deck-1' });

    const ran = await run(ctx, uploaded.id, options);
    expect(ran).toEqual({
      id: uploaded.id,
      status: 'done',
      summary: { notes_added: 2, cards_created: 2, skipped: 0, errors: 0 },
      error_count: 0
    });

    const notes = current.db.select().from(note).all();
    expect(notes).toHaveLength(2);
    for (const row of notes) {
      expect(row).toMatchObject({
        notetype: 'basic',
        versionId: 'basic@1',
        status: 'active',
        source: 'import',
        sourceRef: uploaded.id,
        deckId: 'deck-1'
      });
      expect(row.serverSeq).toBeGreaterThan(0);
    }
    expect(notes.find((row) => row.fields.front === 'りんご')?.fields).toEqual({
      front: 'りんご',
      back: 'apple',
      memo: ''
    });
    expect(current.db.select().from(card).all()).toHaveLength(2);
    const tags = current.db
      .select({ tag: noteTag.tag })
      .from(noteTag)
      .all()
      .map((row) => row.tag);
    expect(tags).toEqual(expect.arrayContaining(['common', 'fruit', 'food', 'jp']));
    const fts = current.sqlite.prepare('SELECT COUNT(*) AS count FROM note_fts').get() as {
      count: number;
    };
    expect(fts.count).toBe(2);

    current.db
      .insert(device)
      .values({
        id: 'device-a',
        name: 'Test device',
        userAgent: null,
        lastSyncAt: null,
        lastServerSeq: 0,
        lastAppliedSeq: 0,
        clockOffsetMs: 0,
        revokedAt: null
      })
      .run();
    const pulled = pullSync(
      { db: current.db, now: NOW, deviceId: 'device-a', lastBackupAt: null },
      { protocol: SYNC_PROTOCOL, since: 0, counts: false }
    );
    expect(pulled.rows.note).toHaveLength(2);
    expect(pulled.rows.card).toHaveLength(2);
    expect(pulled.rows.note_tag.length).toBeGreaterThanOrEqual(4);
    expect(pulled.rows.note[0]).toMatchObject({
      notetype: 'basic',
      status: 'active',
      source: 'import',
      source_ref: uploaded.id
    });
    for (const wireRow of pulled.rows.note) {
      expect((wireRow as { server_seq: number }).server_seq).toBeGreaterThan(0);
    }
  });

  it('re-parses the same job in place when delimiter changes and rejects stale mapping length', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('semicolon.csv'),
      filename: 'semicolon.csv',
      delimiter: 'auto',
      has_header: true
    });
    const initial = await preview(ctx, uploaded.id, basicOptions());
    expect(initial).toMatchObject({
      id: uploaded.id,
      delimiter: 'semicolon',
      has_header: true,
      row_count: 2,
      columns: [
        { index: 0, header: 'front' },
        { index: 1, header: 'back' },
        { index: 2, header: 'tag' }
      ],
      sample_rows: [
        ['uno', 'one', 'numbers'],
        ['dos', 'two', 'numbers']
      ]
    });
    expect(current.db.select().from(importJob).all()).toHaveLength(1);

    // Explicit pipe parsing turns every line into one column; the old length-3
    // mapping must be rejected with 422 and leave the job untouched.
    await expectDomainError(() => preview(ctx, uploaded.id, basicOptions({ delimiter: 'pipe' })), {
      code: 'invalid_input',
      status: 422,
      details: { reason: 'invalid_mapping' }
    });

    const reparsed = await preview(
      ctx,
      uploaded.id,
      basicOptions({
        delimiter: 'pipe',
        mapping: [{ kind: 'field', field_id: 'front' }]
      })
    );
    expect(reparsed).toMatchObject({
      id: uploaded.id,
      delimiter: 'pipe',
      has_header: true,
      row_count: 2,
      columns: [{ index: 0, header: 'front;back;tag' }],
      sample_rows: [['uno;one;numbers'], ['dos;two;numbers']],
      version_id: 'basic@1'
    });
    expect(reparsed.rows[0]).toMatchObject({
      row_number: 2,
      action: 'add',
      cards: 1,
      fields: { front: 'uno;one;numbers', back: '', memo: '' }
    });
    expect(reparsed.totals.notes_to_add).toBe(2);

    const jobs = current.db.select().from(importJob).all();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: uploaded.id, status: 'previewed' });
    expect(jobs[0].options).toMatchObject({
      delimiter: 'pipe',
      mapping: [{ kind: 'field', field_id: 'front' }]
    });
  });

  it('re-parses the same job in place when has_header toggles off and on', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('headerless.tsv'),
      filename: 'headerless.tsv',
      delimiter: 'auto',
      has_header: false
    });
    expect(uploaded).toMatchObject({
      delimiter: 'tab',
      has_header: false,
      row_count: 2,
      columns: [
        { index: 0, header: null },
        { index: 1, header: null }
      ],
      sample_rows: [
        ['猫', 'cat'],
        ['犬', 'dog']
      ]
    });

    const headerless = await preview(
      ctx,
      uploaded.id,
      basicOptions({
        has_header: false,
        mapping: [
          { kind: 'field', field_id: 'front' },
          { kind: 'field', field_id: 'back' }
        ]
      })
    );
    expect(headerless).toMatchObject({
      id: uploaded.id,
      delimiter: 'tab',
      has_header: false,
      row_count: 2,
      columns: [
        { index: 0, header: null },
        { index: 1, header: null }
      ],
      sample_rows: [
        ['猫', 'cat'],
        ['犬', 'dog']
      ]
    });
    expect(headerless.rows[0]).toMatchObject({
      row_number: 1,
      action: 'add',
      fields: { front: '猫', back: 'cat', memo: '' }
    });

    const withHeader = await preview(
      ctx,
      uploaded.id,
      basicOptions({
        has_header: true,
        mapping: [
          { kind: 'field', field_id: 'front' },
          { kind: 'field', field_id: 'back' }
        ]
      })
    );
    expect(withHeader).toMatchObject({
      id: uploaded.id,
      delimiter: 'tab',
      has_header: true,
      row_count: 1,
      columns: [
        { index: 0, header: '猫' },
        { index: 1, header: 'cat' }
      ],
      sample_rows: [['犬', 'dog']]
    });
    expect(withHeader.rows).toHaveLength(1);
    expect(withHeader.rows[0]).toMatchObject({
      row_number: 2,
      action: 'add',
      fields: { front: '犬', back: 'dog', memo: '' }
    });
    expect(withHeader.totals.notes_to_add).toBe(1);

    const jobs = current.db.select().from(importJob).all();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: uploaded.id, status: 'previewed' });
    expect(jobs[0].options).toMatchObject({ has_header: true, delimiter: 'auto' });
  });

  it('skips duplicates when importing the same file twice', async () => {
    const first = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions();
    await run(ctx, first.id, options);
    expect(current.db.select().from(note).all()).toHaveLength(2);

    const second = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });
    expect(second.id).not.toBe(first.id);
    const previewed = await preview(ctx, second.id, options);
    expect(previewed.rows.map((row) => [row.action, row.cards])).toEqual([
      ['skip', 0],
      ['skip', 0]
    ]);
    expect(previewed.totals).toEqual({
      notes_to_add: 0,
      cards_to_create: 0,
      skipped: 2,
      errors: 0,
      warnings: 0
    });

    const ran = await run(ctx, second.id, options);
    expect(ran.summary).toEqual({
      notes_added: 0,
      cards_created: 0,
      skipped: 2,
      errors: 0
    });
    expect(current.db.select().from(note).all()).toHaveLength(2);
    expect(current.db.select().from(card).all()).toHaveLength(2);
  });

  it('handles same-file duplicates, error rows and errors.csv', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('duplicates-errors.csv'),
      filename: 'duplicates-errors.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions();

    await expectDomainError(() => errorCsv(ctx, uploaded.id), {
      code: 'not_found',
      status: 404
    });

    const previewed = await preview(ctx, uploaded.id, options);
    expect(previewed.rows.map((row) => row.action)).toEqual([
      'add',
      'skip',
      'error',
      'add',
      'skip',
      'add',
      'skip'
    ]);
    expect(previewed.rows[2]).toMatchObject({
      row_number: 4,
      action: 'error',
      cards: 0,
      errors: [{ field_id: 'front', reason: 'required' }]
    });
    expect(previewed.rows[3].warnings).toEqual(['missing_columns:2']);
    expect(previewed.rows[6].warnings).toEqual(['extra_columns:1']);
    expect(previewed.totals).toEqual({
      notes_to_add: 3,
      cards_to_create: 3,
      skipped: 3,
      errors: 1,
      warnings: 2
    });

    const ran = await run(ctx, uploaded.id, options);
    expect(ran).toEqual({
      id: uploaded.id,
      status: 'done',
      summary: { notes_added: 3, cards_created: 3, skipped: 3, errors: 1 },
      error_count: 1
    });
    expect(current.db.select().from(note).all()).toHaveLength(3);

    const csv = await errorCsv(ctx, uploaded.id);
    const rows = parseCsvRows(csv, 'comma');
    expect(rows).toEqual([
      ['row_number', 'reason', 'front', 'back', 'tag'],
      ['4', 'front:required', '', 'missing-front', 'err']
    ]);
  });

  it('adds duplicates when duplicate="add"', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('duplicates-errors.csv'),
      filename: 'duplicates-errors.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions({ duplicate: 'add' });
    const previewed = await preview(ctx, uploaded.id, options);
    expect(previewed.totals.notes_to_add).toBe(6);
    expect(previewed.totals.cards_to_create).toBe(6);
    expect(previewed.totals.skipped).toBe(0);
    expect(previewed.totals.errors).toBe(1);

    const ran = await run(ctx, uploaded.id, options);
    expect(ran.summary).toEqual({
      notes_added: 6,
      cards_created: 6,
      skipped: 0,
      errors: 1
    });
    expect(current.db.select().from(note).all()).toHaveLength(6);
  });

  it('rejects preview on a done job with 409 already_done and keeps options/errors frozen', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('duplicates-errors.csv'),
      filename: 'duplicates-errors.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions();
    const ran = await run(ctx, uploaded.id, options);
    expect(ran.summary.notes_added).toBe(3);
    const csvBefore = await errorCsv(ctx, uploaded.id);
    const jobBefore = current.db
      .select()
      .from(importJob)
      .where(eq(importJob.id, uploaded.id))
      .get();

    const changed = basicOptions({ has_header: false, duplicate: 'add' });
    await expectDomainError(() => preview(ctx, uploaded.id, changed), {
      code: 'conflict',
      status: 409,
      details: { reason: 'already_done' }
    });
    await expectDomainError(() => preview(ctx, uploaded.id, options), {
      code: 'conflict',
      status: 409,
      details: { reason: 'already_done' }
    });

    const jobAfter = current.db.select().from(importJob).where(eq(importJob.id, uploaded.id)).get();
    expect(jobAfter?.status).toBe('done');
    expect(jobAfter?.options).toEqual(jobBefore?.options);
    expect(jobAfter?.options).toMatchObject({ has_header: true, duplicate: 'skip' });
    expect(await errorCsv(ctx, uploaded.id)).toBe(csvBefore);
  });

  it('returns the previous result when run is called again for a done job', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions();
    const first = await run(ctx, uploaded.id, options);
    expect(first.summary.notes_added).toBe(2);

    const second = await run(ctx, uploaded.id, options);
    expect(second).toEqual(first);
    const changedOptions = await run(ctx, uploaded.id, basicOptions({ duplicate: 'add' }));
    expect(changedOptions).toEqual(first);
    expect(current.db.select().from(note).all()).toHaveLength(2);
    expect(current.db.select().from(card).all()).toHaveLength(2);
  });

  it('neutralizes CSV formula cells and headers in errors.csv while preserving signed numbers', async () => {
    const uploaded = await upload(ctx, {
      body: new TextEncoder().encode(
        '=front,back\r\n,"=1+1"\r\n,"+sum"\r\n,-5\r\n,"+3"\r\n,"-1.5"\r\n,"-5a"\r\n,"+81 90-1234-5678"\r\n'
      ),
      filename: 'formula.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions({
      mapping: [
        { kind: 'field', field_id: 'front' },
        { kind: 'field', field_id: 'back' }
      ]
    });
    const ran = await run(ctx, uploaded.id, options);
    expect(ran.error_count).toBe(7);
    const rows = parseCsvRows(await errorCsv(ctx, uploaded.id), 'comma');
    expect(rows[0]).toEqual(['row_number', 'reason', "'=front", 'back']);
    expect(rows[1]).toEqual(['2', 'front:required', '', "'=1+1"]);
    expect(rows[2]).toEqual(['3', 'front:required', '', "'+sum"]);
    expect(rows[3]).toEqual(['4', 'front:required', '', '-5']);
    expect(rows[4]).toEqual(['5', 'front:required', '', '+3']);
    expect(rows[5]).toEqual(['6', 'front:required', '', '-1.5']);
    expect(rows[6]).toEqual(['7', 'front:required', '', "'-5a"]);
    expect(rows[7]).toEqual(['8', 'front:required', '', "'+81 90-1234-5678"]);
  });

  it('rolls back notes, cards, tags, FTS and job state when a middle insert fails', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const seqBefore = current.db
      .select({ lastSeq: serverSyncState.lastSeq })
      .from(serverSyncState)
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .get()?.lastSeq;

    current.sqlite.exec(`
      CREATE TRIGGER fail_second_note
      BEFORE INSERT ON note
      WHEN NEW.fields LIKE '%apple%'
      BEGIN
        SELECT RAISE(ABORT, 'boom');
      END;
    `);

    await expect(run(ctx, uploaded.id, basicOptions())).rejects.toThrow();

    expect(current.db.select().from(note).all()).toHaveLength(0);
    expect(current.db.select().from(card).all()).toHaveLength(0);
    expect(current.db.select().from(noteTag).all()).toHaveLength(0);
    const fts = current.sqlite.prepare('SELECT COUNT(*) AS count FROM note_fts').get() as {
      count: number;
    };
    expect(fts.count).toBe(0);
    const job = current.db.select().from(importJob).where(eq(importJob.id, uploaded.id)).get();
    expect(job).toMatchObject({ status: 'previewed', summary: {}, errorRows: [] });
    const seqAfter = current.db
      .select({ lastSeq: serverSyncState.lastSeq })
      .from(serverSyncState)
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .get()?.lastSeq;
    expect(seqAfter).toBe(seqBefore);

    current.sqlite.exec('DROP TRIGGER fail_second_note');
    const retried = await run(ctx, uploaded.id, basicOptions());
    expect(retried.summary.notes_added).toBe(2);
    expect(current.db.select().from(note).all()).toHaveLength(2);
  });
});

describe('service/import validation, limits and encoding', () => {
  it('rejects a stale selected version with 409 conflict', async () => {
    await createCustomType('custom-1@v1');
    const uploaded = await upload(ctx, {
      body: new Uint8Array(Buffer.from('단어,뜻\nりんご,apple\n', 'utf8')),
      filename: 'custom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const customOptions = basicOptions({
      notetype_id: 'custom-1',
      version_id: 'custom-1@v1',
      mapping: [
        { kind: 'field', field_id: 'word' },
        { kind: 'field', field_id: 'meaning' }
      ]
    });

    await createCustomType('custom-1@v2', NOW + 10_000);
    await expectDomainError(() => preview(ctx, uploaded.id, customOptions), {
      code: 'conflict',
      status: 409,
      details: { current_version_id: 'custom-1@v2' }
    });
    await expectDomainError(() => run(ctx, uploaded.id, customOptions), {
      code: 'conflict',
      status: 409,
      details: { current_version_id: 'custom-1@v2' }
    });
    expect(current.db.select().from(note).all()).toHaveLength(0);
  });

  it('rejects unknown or archived note types, missing versions, and deleted source files', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });

    await expectDomainError(
      () =>
        preview(
          ctx,
          uploaded.id,
          basicOptions({ notetype_id: 'missing-type', version_id: 'missing-type@1' })
        ),
      {
        code: 'invalid_input',
        status: 422,
        details: { reason: 'unknown_notetype', notetype_id: 'missing-type' }
      }
    );

    await createCustomType();
    const customOptions = (versionId: string) =>
      basicOptions({
        notetype_id: 'custom-1',
        version_id: versionId,
        mapping: [
          { kind: 'field', field_id: 'word' },
          { kind: 'field', field_id: 'meaning' }
        ]
      });
    current.db.update(noteType).set({ archivedAt: NOW }).where(eq(noteType.id, 'custom-1')).run();
    await expectDomainError(() => preview(ctx, uploaded.id, customOptions('custom-1@v1')), {
      code: 'invalid_input',
      status: 422,
      details: { reason: 'archived_notetype', notetype_id: 'custom-1' }
    });

    current.db
      .update(noteType)
      .set({ archivedAt: null, currentVersionId: 'custom-1@ghost' })
      .where(eq(noteType.id, 'custom-1'))
      .run();
    await expectDomainError(() => preview(ctx, uploaded.id, customOptions('custom-1@ghost')), {
      code: 'invalid_input',
      status: 422,
      details: {
        reason: 'unknown_version',
        notetype_id: 'custom-1',
        version_id: 'custom-1@ghost'
      }
    });

    rmSync(join(ctx.dataDir, 'imports', `${uploaded.id}.csv`));
    await expectDomainError(() => preview(ctx, uploaded.id, basicOptions()), {
      code: 'not_found',
      status: 404
    });
  });

  it('rejects mapping errors with 422 invalid_input', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('basic-bom.csv'),
      filename: 'basic-bom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const badMapping = basicOptions({
      mapping: [{ kind: 'ignore' }, { kind: 'field', field_id: 'back' }, { kind: 'tags' }]
    });
    await expectDomainError(() => preview(ctx, uploaded.id, badMapping), {
      code: 'invalid_input',
      status: 422,
      details: { reason: 'invalid_mapping' }
    });
    const badLength = basicOptions({
      mapping: [{ kind: 'field', field_id: 'front' }]
    });
    await expectDomainError(() => run(ctx, uploaded.id, badLength), {
      code: 'invalid_input',
      status: 422
    });
    const unknownDeck = basicOptions({ deck_id: 'missing-deck' });
    await expectDomainError(() => preview(ctx, uploaded.id, unknownDeck), {
      code: 'invalid_input',
      status: 422,
      details: { reason: 'unknown_deck' }
    });
  });

  it('rejects files over 10MB or 50,000 rows with 413 payload_too_large', async () => {
    const tooBig = new Uint8Array(IMPORT_MAX_BYTES + 1);
    await expectDomainError(
      () =>
        upload(ctx, {
          body: tooBig,
          filename: 'big.csv',
          delimiter: 'auto',
          has_header: true
        }),
      { code: 'payload_too_large', status: 413 }
    );

    const lines = ['front,back'];
    for (let index = 0; index < IMPORT_MAX_ROWS + 1; index += 1) {
      lines.push(`f${index},b${index}`);
    }
    const tooManyRows = new TextEncoder().encode(lines.join('\n'));
    await expectDomainError(
      () =>
        upload(ctx, {
          body: tooManyRows,
          filename: 'many.csv',
          delimiter: 'auto',
          has_header: true
        }),
      { code: 'payload_too_large', status: 413, details: { reason: 'rows' } }
    );
    const blankFlood = new TextEncoder().encode('\n'.repeat(3_000_000));
    await expectDomainError(
      () =>
        upload(ctx, {
          body: blankFlood,
          filename: 'blank.csv',
          delimiter: 'auto',
          has_header: true
        }),
      { code: 'payload_too_large', status: 413, details: { reason: 'rows' } }
    );

    const columnBomb = new TextEncoder().encode(
      `${Array.from({ length: IMPORT_MAX_COLUMNS + 2 }, (_, i) => `c${i}`).join(',')}\na,b\n`
    );
    await expectDomainError(
      () =>
        upload(ctx, {
          body: columnBomb,
          filename: 'columns.csv',
          delimiter: 'auto',
          has_header: true
        }),
      { code: 'payload_too_large', status: 413, details: { reason: 'columns' } }
    );
    expect(current.db.select().from(importJob).all()).toHaveLength(0);
  });

  it('accepts exactly 50,000 data rows with trailing blank lines', async () => {
    const lines = ['front,back'];
    for (let index = 0; index < IMPORT_MAX_ROWS; index += 1) {
      lines.push(`f${index},b${index}`);
    }
    const text = `${lines.join('\n')}\n\n\n`;
    const uploaded = await upload(ctx, {
      body: new TextEncoder().encode(text),
      filename: 'exact-rows.csv',
      delimiter: 'auto',
      has_header: true
    });
    expect(uploaded.row_count).toBe(IMPORT_MAX_ROWS);
    expect(uploaded.sample_rows).toHaveLength(20);
  });

  it('accepts a large single cell within 10MB and handles an unterminated quote', async () => {
    const bigCell = 'x'.repeat(1_000_000);
    const big = await upload(ctx, {
      body: new TextEncoder().encode(`front,back\n${bigCell},b\n`),
      filename: 'big-cell.csv',
      delimiter: 'auto',
      has_header: true
    });
    expect(big.row_count).toBe(1);
    expect(big.sample_rows[0][0]).toHaveLength(1_000_000);

    const unterminated = await upload(ctx, {
      body: new TextEncoder().encode('front,back\n"unterminated,rest'),
      filename: 'quote.csv',
      delimiter: 'auto',
      has_header: true
    });
    expect(unterminated.row_count).toBe(1);
    expect(unterminated.sample_rows[0].join('')).toContain('unterminated');
  });

  it('rejects invalid upload filenames with 422 and never uses them as storage paths', async () => {
    const longName = 'a'.repeat(IMPORT_FILENAME_MAX_LENGTH + 1);
    for (const filename of [
      longName,
      'bad\u0000name.csv',
      'bad\nname.csv',
      'bad\u007fname.csv',
      '   '
    ]) {
      await expectDomainError(
        () =>
          upload(ctx, {
            body: new TextEncoder().encode('front,back\na,b\n'),
            filename,
            delimiter: 'auto',
            has_header: true
          }),
        { code: 'invalid_input', status: 422, details: { reason: 'invalid_filename' } }
      );
    }
    expect(current.db.select().from(importJob).all()).toHaveLength(0);
    expect(existsSync(join(ctx.dataDir, 'imports'))).toBe(false);

    const traversalName = '../evil.csv';
    const uploaded = await upload(ctx, {
      body: new TextEncoder().encode('front,back\na,b\n'),
      filename: traversalName,
      delimiter: 'auto',
      has_header: true
    });
    expect(uploaded.filename).toBe(traversalName);
    expect(existsSync(join(ctx.dataDir, 'imports', `${uploaded.id}.csv`))).toBe(true);
    expect(existsSync(join(ctx.dataDir, 'evil.csv'))).toBe(false);
  });

  it('rejects non-UTF-8 content with 422 invalid_input and reason=encoding', async () => {
    await expectDomainError(
      () =>
        upload(ctx, {
          body: new Uint8Array([0xff, 0xfe, 0x41, 0x00]),
          filename: 'utf16.csv',
          delimiter: 'auto',
          has_header: true
        }),
      { code: 'invalid_input', status: 422, details: { reason: 'encoding' } }
    );
    expect(current.db.select().from(importJob).all()).toHaveLength(0);
  });

  it('validates custom note type required fields and 404s for unknown jobs', async () => {
    await createCustomType();
    const uploaded = await upload(ctx, {
      body: new Uint8Array(Buffer.from('단어,뜻\nりんご,\nみかん,orange\n', 'utf8')),
      filename: 'custom.csv',
      delimiter: 'auto',
      has_header: true
    });
    const options = basicOptions({
      notetype_id: 'custom-1',
      version_id: 'custom-1@v1',
      mapping: [
        { kind: 'field', field_id: 'word' },
        { kind: 'field', field_id: 'meaning' }
      ]
    });
    const previewed = await preview(ctx, uploaded.id, options);
    expect(previewed.rows[0].action).toBe('error');
    expect(previewed.rows[0].errors).toEqual([{ field_id: 'meaning', reason: 'required' }]);
    expect(previewed.rows[1].action).toBe('add');
    expect(previewed.rows[1].cards).toBe(1);

    const ran = await run(ctx, uploaded.id, options);
    expect(ran.summary).toEqual({
      notes_added: 1,
      cards_created: 1,
      skipped: 0,
      errors: 1
    });
    const stored = current.db.select().from(note).get();
    expect(stored).toMatchObject({
      notetype: 'custom-1',
      versionId: 'custom-1@v1',
      source: 'import',
      sourceRef: uploaded.id
    });
    expect(stored?.fields).toEqual({ word: 'みかん', meaning: 'orange', example: '' });

    await expectDomainError(() => preview(ctx, 'missing-job', options), {
      code: 'not_found',
      status: 404
    });
    await expectDomainError(() => run(ctx, 'missing-job', options), {
      code: 'not_found',
      status: 404
    });
    await expectDomainError(() => errorCsv(ctx, 'missing-job'), {
      code: 'not_found',
      status: 404
    });
  });

  it('supports headerless tab-separated files', async () => {
    const uploaded = await upload(ctx, {
      body: bytesOf('headerless.tsv'),
      filename: 'headerless.tsv',
      delimiter: 'auto',
      has_header: false
    });
    expect(uploaded.delimiter).toBe('tab');
    expect(uploaded.has_header).toBe(false);
    expect(uploaded.columns).toEqual([
      { index: 0, header: null },
      { index: 1, header: null }
    ]);
    expect(uploaded.suggested_mapping).toEqual([{ kind: 'ignore' }, { kind: 'ignore' }]);

    const options = basicOptions({
      has_header: false,
      mapping: [
        { kind: 'field', field_id: 'front' },
        { kind: 'field', field_id: 'back' }
      ]
    });
    const ran = await run(ctx, uploaded.id, options);
    expect(ran.summary.notes_added).toBe(2);
    expect(
      current.db
        .select()
        .from(note)
        .all()
        .map((row) => row.fields.front)
    ).toEqual(['猫', '犬']);
  });

  it('parses semicolon and pipe delimiters without explicit delimiter selection', async () => {
    for (const filename of ['semicolon.csv', 'pipe.txt']) {
      const uploaded = await upload(ctx, {
        body: bytesOf(filename),
        filename,
        delimiter: 'auto',
        has_header: true
      });
      const expected = filename === 'semicolon.csv' ? 'semicolon' : 'pipe';
      expect(uploaded.delimiter).toBe(expected);
      expect(uploaded.suggested_mapping[0]).toEqual({ kind: 'field', field_id: 'front' });
      expect(uploaded.row_count).toBe(2);
    }
  });
});
