import Database from 'better-sqlite3';
import type { AppDatabase } from '../../db/client.js';

export const EXPORT_FORMAT = 'dims-export';
export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_CHUNK_BYTES = 64 * 1024;

interface ExportTableSpec {
  name: string;
  select: string;
  jsonColumns?: readonly string[];
  booleanColumns?: readonly string[];
}

/**
 * E 2절 / G 3절 export contract. Every table lists columns explicitly so
 * secrets or server-only tables can never slip in through a wildcard.
 * Deliberately omitted: session, api_token, device, schema_rejection,
 * import_job, audit_log, server_sync_state, note_fts.
 */
export const EXPORT_TABLES: readonly ExportTableSpec[] = [
  {
    name: 'settings',
    select: [
      'id',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'timezone',
      'day_start_hour',
      'theme',
      'mcp_notes_as_draft',
      'desired_retention',
      'learning_steps',
      'relearning_steps',
      'maximum_interval',
      'enable_fuzz',
      'new_per_day',
      'reviews_per_day',
      'bury_siblings',
      'leech_threshold',
      'leech_action',
      'model',
      'weights',
      'weights_version'
    ].join(', '),
    jsonColumns: ['weights'],
    booleanColumns: ['mcp_notes_as_draft', 'enable_fuzz', 'bury_siblings']
  },
  {
    name: 'deck',
    select: [
      'id',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'group_name',
      'name',
      'description'
    ].join(', ')
  },
  {
    name: 'note_type',
    select: [
      'id',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'name',
      'current_version_id',
      'archived_at'
    ].join(', ')
  },
  {
    name: 'note_type_version',
    select: 'id, type_id, parent_id, definition, created_at, device_id, server_seq',
    jsonColumns: ['definition']
  },
  {
    name: 'note',
    select: [
      'id',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'deck_id',
      'notetype',
      'version_id',
      'fields',
      'sort_text',
      'checksum',
      'status',
      'source',
      'source_ref'
    ].join(', '),
    jsonColumns: ['fields']
  },
  {
    name: 'card',
    select: [
      'id',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'note_id',
      'template_id',
      'card_ord',
      'deck_id',
      'state',
      'due_at',
      'stability',
      'stability_fast',
      'difficulty',
      'step',
      'reps',
      'lapses',
      'last_review_at',
      'suspended',
      'buried_until',
      'model_version'
    ].join(', '),
    booleanColumns: ['suspended']
  },
  {
    name: 'note_tag',
    select: 'note_id, tag, created_at, updated_at, deleted_at, device_id, server_seq'
  },
  {
    name: 'review_log',
    select: [
      'id',
      'card_id',
      'kind',
      'rating',
      'review_time',
      'state_before',
      'due_before',
      'last_review_before',
      'stability_before',
      'stability_fast_before',
      'difficulty_before',
      'step_before',
      'reps_before',
      'lapses_before',
      'duration_ms',
      'device_id',
      'device_seq',
      'server_seq',
      'server_received_at',
      'model_version',
      'weights_version',
      'buried_card_ids'
    ].join(', '),
    jsonColumns: ['buried_card_ids']
  },
  {
    name: 'review_undo',
    select: 'id, review_id, created_at, device_id, device_seq, server_seq'
  },
  {
    name: 'media',
    select: [
      'sha256',
      'created_at',
      'updated_at',
      'deleted_at',
      'device_id',
      'server_seq',
      'original_filename',
      'mime',
      'size'
    ].join(', ')
  }
] as const;

type RawRow = Record<string, unknown>;

function mapRow(spec: ExportTableSpec, row: RawRow): Record<string, unknown> {
  const jsonColumns = new Set(spec.jsonColumns ?? []);
  const booleanColumns = new Set(spec.booleanColumns ?? []);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (jsonColumns.has(key)) {
      out[key] = typeof value === 'string' ? JSON.parse(value) : value;
    } else if (booleanColumns.has(key)) {
      out[key] = value === null || value === undefined ? null : Boolean(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

interface RawConnection {
  name: string;
  memory: boolean;
  prepare(sql: string): { iterate(...params: unknown[]): Iterable<RawRow> };
  exec(sql: string): unknown;
  close(): unknown;
}

function rawClientOf(db: AppDatabase): RawConnection {
  const client = (db as unknown as { $client?: RawConnection }).$client;
  if (!client) throw new Error('database client is not available');
  return client;
}

function openSnapshot(db: AppDatabase): { connection: RawConnection; close: () => void } {
  const client = rawClientOf(db);
  if (!client.memory && client.name && client.name !== ':memory:') {
    const reader = new Database(client.name, {
      readonly: true,
      fileMustExist: true
    }) as unknown as RawConnection;
    reader.exec('BEGIN');
    return {
      connection: reader,
      close: () => {
        try {
          reader.exec('ROLLBACK');
        } catch {
          // Already closed or rolled back.
        }
        reader.close();
      }
    };
  }
  client.exec('BEGIN');
  return {
    connection: client,
    close: () => {
      try {
        client.exec('ROLLBACK');
      } catch {
        // Already closed or rolled back.
      }
    }
  };
}

/**
 * Streaming whole-database JSON export (E 2절, G 3절, I 5절).
 * One read transaction snapshot; each table is iterated row by row and
 * emitted in ~64KB chunks so memory stays bounded for large databases.
 */
export function stream(ctx: { db: AppDatabase; now: number }): ReadableStream<Uint8Array> {
  const snapshot = openSnapshot(ctx.db);
  const encoder = new TextEncoder();
  const preamble = `{"format":${JSON.stringify(EXPORT_FORMAT)},"format_version":${EXPORT_FORMAT_VERSION},"exported_at":${ctx.now},"data":{`;

  let closed = false;
  const closeSnapshot = () => {
    if (closed) return;
    closed = true;
    snapshot.close();
  };

  let started = false;
  let done = false;
  let tableIndex = 0;
  let iterator: Iterator<RawRow> | undefined;
  let rowComma = false;
  let buffer = '';
  let currentSpec: ExportTableSpec | undefined;

  function nextChunk(): string | null {
    while (buffer.length < EXPORT_CHUNK_BYTES && !done) {
      if (!started) {
        buffer += preamble;
        started = true;
        continue;
      }
      if (!iterator) {
        if (tableIndex >= EXPORT_TABLES.length) {
          buffer += '}}';
          done = true;
          continue;
        }
        const spec = EXPORT_TABLES[tableIndex]!;
        if (tableIndex > 0) buffer += ',';
        buffer += `${JSON.stringify(spec.name)}:[`;
        currentSpec = spec;
        rowComma = false;
        iterator = snapshot.connection
          .prepare(`SELECT ${spec.select} FROM ${spec.name}`)
          .iterate()
          [Symbol.iterator]();
        continue;
      }
      const next = iterator.next();
      if (next.done) {
        buffer += ']';
        iterator = undefined;
        currentSpec = undefined;
        tableIndex += 1;
        continue;
      }
      if (rowComma) buffer += ',';
      buffer += JSON.stringify(mapRow(currentSpec!, next.value));
      rowComma = true;
    }

    if (buffer.length === 0) return null;
    const chunk = buffer;
    buffer = '';
    return chunk;
  }

  return new ReadableStream<Uint8Array>({
    pull(controller) {
      try {
        const chunk = nextChunk();
        if (chunk === null) {
          closeSnapshot();
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(chunk));
      } catch (error) {
        closeSnapshot();
        controller.error(error);
      }
    },
    cancel() {
      closeSnapshot();
    }
  });
}
