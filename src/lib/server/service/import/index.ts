/**
 * CSV/TSV import service (D 5절, E 2절 임포트 API, I 5절 import).
 *
 * `upload` stores the immutable source file under `DATA_DIR/imports/<id>.csv`
 * and creates a `previewed` job. `preview` re-parses the stored file with the
 * submitted options and returns the first 20 validated rows plus totals. `run`
 * writes all accepted notes in one `BEGIN IMMEDIATE` transaction, reusing
 * `service/notes` + `core/cardgen` for rule validation/card generation, and
 * updates the job status/summary/error rows atomically. A completed job returns
 * its previous result on re-run. `errorCsv` serializes failed rows.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import {
  ImportLimitError,
  analyzeImportRows,
  applyImportDuplicateRules,
  decodeUtf8,
  parseImportDocument,
  sampleRows,
  serializeCsv,
  suggestMapping,
  validateImportMapping,
  type ImportColumn,
  type ImportDelimiter,
  type ParsedImportDocument,
  type ValidatedImportRow
} from '../../../core/import/index.js';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import {
  validateImportFilename,
  type ColumnMap,
  type ImportOptions,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type ImportTotalsResponse
} from '../../../shared/schema/import.js';
import type { DelimiterOption } from '../../../core/import/delimiter.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_SAMPLE_ROWS
} from '../../../shared/limits.js';
import { deck, importJob, note, noteType, noteTypeVersion } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import {
  insertPreparedNotes,
  prepareAddNotes,
  type AddNoteInput,
  type PreparedNote
} from '../notes/index.js';

export interface ImportContext extends ServiceContext {
  /** `DATA_DIR`; tests pass a temporary directory. */
  dataDir: string;
}

export interface UploadInput {
  body: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>;
  filename: string;
  delimiter?: DelimiterOption;
  has_header?: boolean;
}

export interface ImportUploadResponse {
  id: string;
  filename: string;
  delimiter: ImportDelimiter;
  has_header: boolean;
  row_count: number;
  columns: ImportColumn[];
  sample_rows: string[][];
  notetype_id: 'basic';
  version_id: string;
  suggested_mapping: ColumnMap[];
}

export type { ImportPreviewResponse, ImportPreviewRow, ImportTotalsResponse };

export interface ImportSummary {
  notes_added: number;
  cards_created: number;
  skipped: number;
  errors: number;
}

export interface ImportRunResponse {
  id: string;
  status: 'done';
  summary: ImportSummary;
  error_count: number;
}

interface StoredImportErrorRow {
  row_number: number;
  reason: string;
  cells: string[];
}

function invalidImport(message: string, details: Record<string, unknown>): DomainError {
  // E 2절: encoding and mapping validation failures are 422 invalid_input.
  return new DomainError('invalid_input', message, details, 422);
}

function payloadTooLarge(message: string, details: Record<string, unknown>): DomainError {
  return new DomainError('payload_too_large', message, details);
}

function importFilePath(dataDir: string, id: string): string {
  return join(dataDir, 'imports', `${id}.csv`);
}

function isReadableStream(
  value: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>
): value is ReadableStream<Uint8Array> {
  return typeof (value as ReadableStream<Uint8Array>).getReader === 'function';
}

async function readUploadBytes(
  body: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>
): Promise<Uint8Array> {
  if (!isReadableStream(body)) {
    const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
    if (bytes.byteLength > IMPORT_MAX_BYTES) {
      throw payloadTooLarge('import file exceeds 10MB', {
        reason: 'bytes',
        max_bytes: IMPORT_MAX_BYTES
      });
    }
    return bytes;
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      size += value.byteLength;
      if (size > IMPORT_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw payloadTooLarge('import file exceeds 10MB', {
          reason: 'bytes',
          max_bytes: IMPORT_MAX_BYTES
        });
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    await reader.cancel().catch(() => undefined);
    throw error;
  }

  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function decodeStored(bytes: Uint8Array): string {
  const bytesTooLarge = bytes.byteLength > IMPORT_MAX_BYTES;
  if (bytesTooLarge) {
    throw payloadTooLarge('import file exceeds 10MB', {
      reason: 'bytes',
      max_bytes: IMPORT_MAX_BYTES
    });
  }
  const text = decodeUtf8(bytes);
  if (text === null) {
    throw invalidImport('Import file must be UTF-8', { reason: 'encoding' });
  }
  return text;
}

async function readJobBytes(ctx: ImportContext, id: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(importFilePath(ctx.dataDir, id)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new DomainError('not_found', `import source file for "${id}" does not exist`);
    }
    throw error;
  }
}

function getJob(ctx: ImportContext, id: string) {
  const job = ctx.db.select().from(importJob).where(eq(importJob.id, id)).get();
  if (!job) {
    throw new DomainError('not_found', `import job "${id}" does not exist`);
  }
  return job;
}

function parseOptionsDocument(
  text: string,
  options: { delimiter: DelimiterOption; has_header: boolean }
): ParsedImportDocument {
  try {
    const document = parseImportDocument(text, options);
    if (document.rows.length > IMPORT_MAX_ROWS) {
      throw new ImportLimitError('rows', IMPORT_MAX_ROWS);
    }
    return document;
  } catch (error) {
    if (error instanceof ImportLimitError) {
      if (error.limit === 'columns') {
        throw payloadTooLarge(`import row exceeds ${IMPORT_MAX_COLUMNS} columns`, {
          reason: 'columns',
          max_columns: IMPORT_MAX_COLUMNS
        });
      }
      throw payloadTooLarge(`import file exceeds ${IMPORT_MAX_ROWS} rows`, {
        reason: 'rows',
        max_rows: IMPORT_MAX_ROWS
      });
    }
    throw error;
  }
}

function resolveNoteType(ctx: ImportContext, options: ImportOptions): NoteTypeDefinition {
  const typeRow = ctx.db.select().from(noteType).where(eq(noteType.id, options.notetype_id)).get();
  if (!typeRow || typeRow.deletedAt !== null) {
    throw invalidImport(`unknown note type "${options.notetype_id}"`, {
      reason: 'unknown_notetype',
      notetype_id: options.notetype_id
    });
  }
  if (typeRow.archivedAt !== null) {
    throw invalidImport(`note type "${options.notetype_id}" is archived`, {
      reason: 'archived_notetype',
      notetype_id: options.notetype_id
    });
  }
  if (typeRow.currentVersionId !== options.version_id) {
    throw new DomainError('conflict', 'Selected note type version is not the current version', {
      current_version_id: typeRow.currentVersionId
    });
  }
  const versionRow = ctx.db
    .select()
    .from(noteTypeVersion)
    .where(
      and(
        eq(noteTypeVersion.typeId, options.notetype_id),
        eq(noteTypeVersion.id, options.version_id)
      )
    )
    .get();
  if (!versionRow) {
    throw invalidImport(`unknown note type version "${options.version_id}"`, {
      reason: 'unknown_version',
      notetype_id: options.notetype_id,
      version_id: options.version_id
    });
  }
  return versionRow.definition;
}

function assertDeck(ctx: ImportContext, options: ImportOptions): void {
  const deckRow = ctx.db
    .select({ id: deck.id, deletedAt: deck.deletedAt })
    .from(deck)
    .where(eq(deck.id, options.deck_id))
    .get();
  if (!deckRow || deckRow.deletedAt !== null) {
    throw invalidImport(`unknown or deleted deck "${options.deck_id}"`, {
      reason: 'unknown_deck',
      deck_id: options.deck_id
    });
  }
}

function validateOptionsAgainstDocument(
  ctx: ImportContext,
  document: ParsedImportDocument,
  options: ImportOptions
): NoteTypeDefinition {
  const definition = resolveNoteType(ctx, options);
  assertDeck(ctx, options);
  const mapping = validateImportMapping({
    definition,
    notetype_id: options.notetype_id,
    column_count: document.column_count,
    mapping: options.mapping
  });
  if (!mapping.ok) {
    throw invalidImport('Invalid column mapping', {
      reason: 'invalid_mapping',
      errors: mapping.errors
    });
  }
  return definition;
}

function existingActiveChecksums(ctx: ImportContext, notetypeId: string): Set<number> {
  const rows = ctx.db
    .select({ checksum: note.checksum })
    .from(note)
    .where(and(eq(note.notetype, notetypeId), eq(note.status, 'active'), isNull(note.deletedAt)))
    .all();
  return new Set(rows.map((row) => row.checksum));
}

function toPreviewRow(row: ValidatedImportRow): ImportPreviewRow {
  return {
    row_number: row.row_number,
    fields: row.fields,
    tags: row.tags,
    action: row.action,
    cards: row.cards,
    warnings: row.warnings,
    errors: row.errors
  };
}

function summaryOfDone(job: typeof importJob.$inferSelect): ImportRunResponse {
  const summary = (job.summary ?? {}) as Partial<ImportSummary>;
  const errorRows = Array.isArray(job.errorRows) ? job.errorRows : [];
  return {
    id: job.id,
    status: 'done',
    summary: {
      notes_added: Number(summary.notes_added ?? 0),
      cards_created: Number(summary.cards_created ?? 0),
      skipped: Number(summary.skipped ?? 0),
      errors: Number(summary.errors ?? 0)
    },
    error_count: errorRows.length
  };
}

function formatErrorReason(errors: ValidatedImportRow['errors']): string {
  return errors
    .map((error) => (error.field_id ? `${error.field_id}:${error.reason}` : error.reason))
    .join(';');
}

async function upload(ctx: ImportContext, input: UploadInput): Promise<ImportUploadResponse> {
  const filenameCheck = validateImportFilename(input.filename);
  if (!filenameCheck.ok) {
    throw new DomainError(
      'invalid_input',
      filenameCheck.message,
      filenameCheck.details,
      filenameCheck.status
    );
  }
  const filename = filenameCheck.filename;
  const delimiterOption: DelimiterOption = input.delimiter ?? 'auto';
  const hasHeader = input.has_header ?? true;

  const bytes = await readUploadBytes(input.body);
  const text = decodeStored(bytes);
  const document = parseOptionsDocument(text, {
    delimiter: delimiterOption,
    has_header: hasHeader
  });

  const basicType = ctx.db.select().from(noteType).where(eq(noteType.id, 'basic')).get();
  const versionId = basicType?.currentVersionId ?? 'basic@1';
  const basicVersion = ctx.db
    .select()
    .from(noteTypeVersion)
    .where(and(eq(noteTypeVersion.typeId, 'basic'), eq(noteTypeVersion.id, versionId)))
    .get();
  if (!basicVersion) {
    throw new DomainError('internal', 'basic note type version is missing');
  }

  const id = uuidv7(ctx.now);
  const path = importFilePath(ctx.dataDir, id);
  await mkdir(join(ctx.dataDir, 'imports'), { recursive: true });
  await writeFile(path, bytes);

  const initialOptions: Record<string, unknown> = {
    delimiter: delimiterOption,
    has_header: hasHeader
  };

  try {
    ctx.db
      .insert(importJob)
      .values({
        id,
        createdAt: ctx.now,
        filename,
        options: initialOptions,
        status: 'previewed',
        summary: {},
        errorRows: []
      })
      .run();
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }

  return {
    id,
    filename,
    delimiter: document.delimiter,
    has_header: hasHeader,
    row_count: document.rows.length,
    columns: document.columns,
    sample_rows: sampleRows(document.rows, IMPORT_SAMPLE_ROWS),
    notetype_id: 'basic',
    version_id: versionId,
    suggested_mapping: suggestMapping(document.columns, basicVersion.definition, 'basic')
  };
}

async function prepareDocument(
  ctx: ImportContext,
  id: string,
  options: ImportOptions
): Promise<{
  job: typeof importJob.$inferSelect;
  document: ParsedImportDocument;
  definition: NoteTypeDefinition;
}> {
  const job = getJob(ctx, id);
  const bytes = await readJobBytes(ctx, id);
  const text = decodeStored(bytes);
  const document = parseOptionsDocument(text, {
    delimiter: options.delimiter,
    has_header: options.has_header
  });
  const definition = validateOptionsAgainstDocument(ctx, document, options);
  return { job, document, definition };
}

async function preview(
  ctx: ImportContext,
  id: string,
  options: ImportOptions
): Promise<ImportPreviewResponse> {
  const existingJob = getJob(ctx, id);
  if (existingJob.status === 'done') {
    throw new DomainError('conflict', 'Import job is already done', {
      reason: 'already_done'
    });
  }
  const { document, definition } = await prepareDocument(ctx, id, options);
  const base = await analyzeImportRows({ document, options, definition });
  const existing = existingActiveChecksums(ctx, options.notetype_id);
  const resolved = applyImportDuplicateRules(base.rows, existing, options.duplicate);

  const updated = ctx.db
    .update(importJob)
    .set({ options: { ...options } })
    .where(and(eq(importJob.id, id), eq(importJob.status, 'previewed')))
    .run();
  if (updated.changes === 0) {
    const job = getJob(ctx, id);
    if (job.status === 'done') {
      throw new DomainError('conflict', 'Import job is already done', {
        reason: 'already_done'
      });
    }
  }

  return {
    id,
    delimiter: document.delimiter,
    has_header: options.has_header,
    row_count: document.rows.length,
    columns: document.columns,
    sample_rows: sampleRows(document.rows, IMPORT_SAMPLE_ROWS),
    version_id: options.version_id,
    rows: resolved.rows.slice(0, IMPORT_SAMPLE_ROWS).map(toPreviewRow),
    totals: resolved.totals
  };
}

async function run(
  ctx: ImportContext,
  id: string,
  options: ImportOptions
): Promise<ImportRunResponse> {
  const initialJob = getJob(ctx, id);
  if (initialJob.status === 'done') {
    return summaryOfDone(initialJob);
  }

  const { document, definition } = await prepareDocument(ctx, id, options);
  const base = await analyzeImportRows({
    document,
    options,
    definition,
    noteIdForRow: () => uuidv7(ctx.now)
  });
  document.rows.length = 0;

  const inputs: AddNoteInput[] = [];

  base.rows.forEach((row) => {
    if (row.action === 'error' || row.errors.length > 0 || !row.build) return;
    inputs.push({
      id: row.build.noteId,
      deckId: options.deck_id,
      notetype: options.notetype_id,
      versionId: options.version_id,
      fields: row.fields,
      status: 'active',
      source: 'import',
      sourceRef: id,
      tags: row.tags,
      createdAt: ctx.now,
      updatedAt: ctx.now,
      deviceId: ctx.deviceId ?? null,
      precomputed: {
        cards: row.build.cards,
        sortText: row.build.sortText,
        checksum: row.build.checksum
      }
    });
  });

  const { prepared, errors } = await prepareAddNotes(ctx, inputs);
  inputs.length = 0;
  if (errors.length > 0) {
    throw invalidImport('Import rows failed note validation', {
      reason: 'note_validation',
      errors
    });
  }

  const preparedById = new Map(prepared.map((item) => [item.id, item] as const));

  const result = ctx.db.transaction(
    (tx): ImportRunResponse => {
      const job = tx.select().from(importJob).where(eq(importJob.id, id)).get();
      if (!job) {
        throw new DomainError('not_found', `import job "${id}" does not exist`);
      }
      if (job.status === 'done') {
        return summaryOfDone(job);
      }

      const typeRow = tx.select().from(noteType).where(eq(noteType.id, options.notetype_id)).get();
      if (!typeRow || typeRow.deletedAt !== null) {
        throw invalidImport(`unknown note type "${options.notetype_id}"`, {
          reason: 'unknown_notetype',
          notetype_id: options.notetype_id
        });
      }
      if (typeRow.currentVersionId !== options.version_id) {
        throw new DomainError('conflict', 'Selected note type version is not the current version', {
          current_version_id: typeRow.currentVersionId
        });
      }

      const deckRow = tx
        .select({ id: deck.id, deletedAt: deck.deletedAt })
        .from(deck)
        .where(eq(deck.id, options.deck_id))
        .get();
      if (!deckRow || deckRow.deletedAt !== null) {
        throw invalidImport(`unknown or deleted deck "${options.deck_id}"`, {
          reason: 'unknown_deck',
          deck_id: options.deck_id
        });
      }

      const existing = new Set(
        tx
          .select({ checksum: note.checksum })
          .from(note)
          .where(
            and(
              eq(note.notetype, options.notetype_id),
              eq(note.status, 'active'),
              isNull(note.deletedAt)
            )
          )
          .all()
          .map((row) => row.checksum)
      );

      const resolved = applyImportDuplicateRules(base.rows, existing, options.duplicate);
      const selected: PreparedNote[] = [];
      resolved.rows.forEach((row) => {
        if (row.action !== 'add') return;
        const item = row.build ? preparedById.get(row.build.noteId) : undefined;
        if (!item) {
          throw new Error(`prepared note missing for import row ${row.row_number}`);
        }
        selected.push(item);
      });

      insertPreparedNotes(tx, ctx, selected);

      const summary: ImportSummary = {
        notes_added: selected.length,
        cards_created: selected.reduce((total, item) => total + item.cards.length, 0),
        skipped: resolved.totals.skipped,
        errors: resolved.totals.errors
      };
      const errorRows: StoredImportErrorRow[] = resolved.rows
        .filter((row) => row.action === 'error')
        .map((row) => ({
          row_number: row.row_number,
          reason: formatErrorReason(row.errors),
          cells: row.cells
        }));

      tx.update(importJob)
        .set({
          status: 'done',
          options: { ...options },
          summary: { ...summary },
          errorRows
        })
        .where(eq(importJob.id, id))
        .run();

      return {
        id,
        status: 'done',
        summary,
        error_count: errorRows.length
      };
    },
    { behavior: 'immediate' }
  );
  return result;
}

function columnNamesOf(document: ParsedImportDocument): string[] {
  if (document.has_header && document.header) {
    return Array.from({ length: document.column_count }, (_, index) => {
      const header = document.header?.[index] ?? '';
      return header.length > 0 ? header : `column_${index + 1}`;
    });
  }
  const count = document.column_count;
  return Array.from({ length: count }, (_, index) => `column_${index + 1}`);
}

async function errorCsv(ctx: ImportContext, id: string): Promise<string> {
  const job = getJob(ctx, id);
  const errorRows = Array.isArray(job.errorRows) ? (job.errorRows as StoredImportErrorRow[]) : [];
  if (job.status !== 'done' || errorRows.length === 0) {
    throw new DomainError('not_found', 'No import error rows are available');
  }

  const options = job.options as unknown as ImportOptions;
  const bytes = await readJobBytes(ctx, id);
  const text = decodeStored(bytes);
  const document = parseOptionsDocument(text, {
    delimiter: options.delimiter,
    has_header: options.has_header
  });
  const columnNames = columnNamesOf(document);
  const csvRows: string[][] = [['row_number', 'reason', ...columnNames]];

  for (const row of errorRows) {
    const cells = Array.from(
      { length: document.column_count },
      (_, index) => row.cells?.[index] ?? ''
    );
    csvRows.push([String(row.row_number), row.reason, ...cells]);
  }

  return serializeCsv(csvRows);
}

export { upload, preview, run, errorCsv };
