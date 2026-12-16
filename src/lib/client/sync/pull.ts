/**
 * Applies one pull page atomically (F 4절, J 6절).
 *
 * Rows, inbox resolution, outbox re-application and the cursor advance all live
 * in one Dexie transaction. Throwing inside `beforeCommit` rolls everything
 * back, which is how F 8-16 (tab closed mid-page) is tested.
 */
import type { DimsDB } from '../db/dexie.js';
import type { SchemaInboxRow, SyncEntity } from '../db/tables.js';
import { getSyncState } from './state.js';
import type { PullPage } from './protocol.js';
import { applyOutboxOpLocally } from './reapply.js';
import { mergeDuplicateLocalReviewData } from './review-log-merge.js';

const APPLY_ORDER: readonly SyncEntity[] = [
  'note_type_version',
  'note_type',
  'deck',
  'note',
  'card',
  'note_tag',
  'review_log',
  'review_undo',
  'settings',
  'media'
];

export interface ApplyPullOptions {
  beforeCommit?: () => void | Promise<void>;
}

export interface PullApplyResult {
  applied: number;
  inboxed: number;
  lastServerSeq: number;
  /** Tables actually written locally, deduplicated (for the sync bus). */
  tables: string[];
}

export async function applyPullPage(
  db: DimsDB,
  page: PullPage,
  options: ApplyPullOptions = {}
): Promise<PullApplyResult> {
  const pageVersionIds = new Set(
    (page.rows.note_type_version ?? []).map((row) => String((row as { id?: unknown }).id))
  );
  let applied = 0;
  let inboxed = 0;
  let lastServerSeq = 0;
  const writtenTables = new Set<string>();
  await db.transaction(
    'rw',
    [
      db.settings,
      db.deck,
      db.note_type,
      db.note_type_version,
      db.note,
      db.card,
      db.note_tag,
      db.review_log,
      db.review_undo,
      db.media,
      db.schema_inbox,
      db.schema_conflict,
      db.outbox,
      db.sync_state
    ],
    async () => {
      const changed = new Set<string>();
      const markRow = (entity: SyncEntity, id: string): void => {
        writtenTables.add(entity);
        changed.add(`${entity}:${id}`);
        applied += 1;
      };

      for (const entity of APPLY_ORDER) {
        const rows = page.rows[entity];
        if (!rows || rows.length === 0) continue;

        if (entity === 'note') {
          const candidates: Array<{
            row: Record<string, unknown>;
            id: string;
            versionId: string;
          }> = [];
          const missingVersionIds = new Set<string>();
          for (const raw of rows) {
            const row = raw as Record<string, unknown>;
            const id = rowKey(entity, row);
            if (!id) continue;
            const versionId = String(row.version_id ?? '');
            candidates.push({ row, id, versionId });
            if (!pageVersionIds.has(versionId)) missingVersionIds.add(versionId);
          }

          // Resolve the version check for the page's notes in one batched read.
          const storedVersionIds = new Set<string>();
          if (missingVersionIds.size > 0) {
            const versionIds = [...missingVersionIds];
            const found = await db.note_type_version.bulkGet(versionIds);
            for (let index = 0; index < versionIds.length; index += 1) {
              if (found[index] !== undefined) storedVersionIds.add(versionIds[index]!);
            }
          }

          const ready: Record<string, unknown>[] = [];
          const deferred: SchemaInboxRow[] = [];
          for (const { row, id, versionId } of candidates) {
            if (!pageVersionIds.has(versionId) && !storedVersionIds.has(versionId)) {
              deferred.push({
                server_seq: Number(row.server_seq ?? 0),
                entity,
                payload: row
              });
              writtenTables.add('schema_inbox');
              inboxed += 1;
              continue;
            }
            ready.push(toLocalRow(entity, row));
            markRow(entity, id);
            lastServerSeq = Math.max(lastServerSeq, Number(row.server_seq ?? 0));
          }
          if (ready.length > 0) await bulkPutRows(db, entity, ready);
          if (deferred.length > 0) await db.schema_inbox.bulkPut(deferred);
          continue;
        }

        const localRows: Record<string, unknown>[] = [];
        for (const raw of rows) {
          const row = raw as Record<string, unknown>;
          const id = rowKey(entity, row);
          if (!id) continue;
          localRows.push(toLocalRow(entity, row));
          markRow(entity, id);
          lastServerSeq = Math.max(lastServerSeq, Number(row.server_seq ?? 0));
        }
        if (localRows.length > 0) await bulkPutRows(db, entity, localRows);
      }

      // Definitions that arrived in this page can release inbox rows.
      const inboxRows = await db.schema_inbox.toArray();
      if (inboxRows.length > 0) {
        const inboxVersionIds = new Set<string>();
        for (const inbox of inboxRows) {
          if (inbox.entity === 'note') {
            inboxVersionIds.add(String(inbox.payload.version_id ?? ''));
          }
        }
        const resolvableVersions = new Set<string>();
        if (inboxVersionIds.size > 0) {
          const versionIds = [...inboxVersionIds];
          const found = await db.note_type_version.bulkGet(versionIds);
          for (let index = 0; index < versionIds.length; index += 1) {
            if (found[index] !== undefined) resolvableVersions.add(versionIds[index]!);
          }
        }

        const resolvedByEntity = new Map<SyncEntity, Record<string, unknown>[]>();
        const inboxKeys: Array<[number, SyncEntity]> = [];
        for (const inbox of inboxRows) {
          const row = inbox.payload;
          const versionId = inbox.entity === 'note' ? String(row.version_id ?? '') : '';
          const resolvable = inbox.entity !== 'note' || resolvableVersions.has(versionId);
          if (!resolvable) continue;
          const id = rowKey(inbox.entity, row);
          let list = resolvedByEntity.get(inbox.entity);
          if (!list) {
            list = [];
            resolvedByEntity.set(inbox.entity, list);
          }
          list.push(toLocalRow(inbox.entity, row));
          writtenTables.add(inbox.entity);
          writtenTables.add('schema_inbox');
          inboxKeys.push([inbox.server_seq, inbox.entity]);
          if (id) changed.add(`${inbox.entity}:${id}`);
          applied += 1;
        }
        for (const [entity, resolvedRows] of resolvedByEntity) {
          await bulkPutRows(db, entity, resolvedRows);
        }
        if (inboxKeys.length > 0) await db.schema_inbox.bulkDelete(inboxKeys);
      }

      // Legacy duplicates are merged before outbox re-application so pending
      // undo ops see the canonical server review id. Skip the merge pass when
      // no local temporary rows exist; the index count reads no review rows.
      const [temporaryLogs, temporaryUndos] = await Promise.all([
        db.review_log.where('server_seq').equals(0).count(),
        db.review_undo.where('server_seq').equals(0).count()
      ]);
      if (temporaryLogs > 0 || temporaryUndos > 0) {
        const merged = await mergeDuplicateLocalReviewData(db);
        for (const table of merged.changedTables) writtenTables.add(table);
      }

      const pending = await db.outbox.orderBy('device_seq').toArray();
      for (const op of pending) {
        if (changed.has(`${op.entity}:${op.entity_id}`)) {
          const written = await applyOutboxOpLocally(db, op);
          for (const table of written) writtenTables.add(table);
        }
      }

      const previousState = await db.sync_state.get('singleton');
      const state = previousState ?? (await getSyncState(db));
      if (!previousState) writtenTables.add('sync_state');
      const nextSeq = page.next_since ?? lastServerSeq;
      const nextState = {
        ...state,
        last_server_seq: Math.max(state.last_server_seq, nextSeq),
        server_epoch: page.epoch,
        last_backup_at: page.last_backup_at
      };
      if (
        nextState.last_server_seq !== state.last_server_seq ||
        nextState.server_epoch !== state.server_epoch ||
        nextState.last_backup_at !== state.last_backup_at
      ) {
        await db.sync_state.put(nextState);
        writtenTables.add('sync_state');
      }

      options.beforeCommit?.();
    }
  );

  return { applied, inboxed, lastServerSeq, tables: [...writtenTables] };
}

async function bulkPutRows(
  db: DimsDB,
  entity: SyncEntity,
  rows: Record<string, unknown>[]
): Promise<void> {
  const table = db.table(entity) as unknown as {
    bulkPut(values: unknown[]): Promise<unknown>;
  };
  await table.bulkPut(rows);
}

/**
 * Server wire rows carry real booleans (drizzle `integer({ mode: 'boolean' })`
 * columns: card `suspended`, settings `mcp_notes_as_draft`/`enable_fuzz`/
 * `bury_siblings`), while IndexedDB rows store 0/1. Convert before storing so
 * the local mappers (`=== 1`) keep working after a pull.
 */
function toLocalRow(entity: string, row: Record<string, unknown>): Record<string, unknown> {
  if (entity === 'card' && typeof row.suspended === 'boolean') {
    return { ...row, suspended: row.suspended ? 1 : 0 };
  }
  if (entity === 'settings') {
    let out = row;
    for (const key of ['mcp_notes_as_draft', 'enable_fuzz', 'bury_siblings'] as const) {
      const value = row[key];
      if (typeof value === 'boolean') {
        if (out === row) out = { ...row };
        out[key] = value ? 1 : 0;
      }
    }
    return out;
  }
  return row;
}

function rowKey(entity: SyncEntity, row: Record<string, unknown>): string | null {
  if (entity === 'settings') return 'singleton';
  if (entity === 'note_tag') return `${String(row.note_id ?? '')}:${String(row.tag ?? '')}`;
  if (entity === 'media') return String(row.sha256 ?? '');
  return row.id === undefined ? null : String(row.id);
}
