/**
 * Sync engine: media → push → pull, serialized across tabs (F 4절, J 6절).
 */
import type { DimsDB } from '../db/dexie.js';
import { SYNCED_TABLES } from '../db/tables.js';
import type { LocalBus } from '../bus.js';
import type { SyncLock } from './lock.js';
import { navigatorLock } from './lock.js';
import { uploadPendingMedia, type MediaUploadOutcome } from './media-upload.js';
import { pushOutbox, type PushOutcome } from './push.js';
import { applyPullPage } from './pull.js';
import type { SyncTransport } from './protocol.js';
import type { SyncCounts } from '../../shared/schema/sync.js';
import { CLOCK_SKEW_MS } from '../../shared/limits.js';
import { SYNC_PROTOCOL } from './protocol.js';
import { getSyncState } from './state.js';
import { countActiveRows, collectTodayQueueMediaShas } from '../repo/index.js';
import { prefetchMedia } from '../media/cache.js';

export type SyncEngineState =
  | 'idle'
  | 'syncing'
  | 'offline'
  | 'auth_required'
  | 'device_revoked'
  | 'device_changed'
  | 'upgrade_required'
  | 'error';

/** Active-row counts compared on the last pull page (F 4절 건수 확인). */
export type Counts = SyncCounts;

export interface SyncStatus {
  state: SyncEngineState;
  pending: number;
  mediaPending: number;
  clockSkewMs: number;
  clockSkewWarning: boolean;
  countMismatch: Counts | null;
  errors: string[];
  lastSyncedAt: number | null;
}

export interface SyncRunResult {
  state: SyncEngineState;
  pulled: number;
  upload?: MediaUploadOutcome;
  push?: PushOutcome;
  countMismatch: Counts | null;
  errors: string[];
  skipped: boolean;
}

export interface SyncEngineOptions {
  db: DimsDB;
  transport: SyncTransport;
  lock?: SyncLock;
  bus?: LocalBus;
  now?: () => number;
  collectQueueMediaShas?: (now: number) => Promise<string[]>;
  prefetch?: boolean;
}

type Listener = (status: SyncStatus) => void;

export class SyncEngine {
  private readonly db: DimsDB;
  private readonly transport: SyncTransport;
  private readonly lock: SyncLock;
  private readonly bus: LocalBus | undefined;
  private readonly now: () => number;
  private readonly collectQueueMediaShas: (now: number) => Promise<string[]>;
  private readonly prefetchEnabled: boolean;
  private readonly listeners = new Set<Listener>();

  private queuedCounts = false;
  private inFlight: Promise<SyncRunResult> | null = null;
  private pausedState: SyncEngineState | null = null;
  private status: SyncStatus = {
    state: 'idle',
    pending: 0,
    mediaPending: 0,
    clockSkewMs: 0,
    clockSkewWarning: false,
    countMismatch: null,
    errors: [],
    lastSyncedAt: null
  };

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.transport = options.transport;
    this.lock = options.lock ?? navigatorLock();
    this.bus = options.bus;
    this.now = options.now ?? Date.now;
    this.collectQueueMediaShas =
      options.collectQueueMediaShas ?? ((now) => collectTodayQueueMediaShas(this.db, now));
    this.prefetchEnabled = options.prefetch ?? true;
  }

  getStatus(): SyncStatus {
    return { ...this.status, errors: [...this.status.errors] };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stops automatic sync until the user resolves D12 (F 6절). */
  pauseForDeviceChange(): void {
    this.pausedState = 'device_changed';
    this.update({ state: 'device_changed' });
  }

  resume(): void {
    this.pausedState = null;
    this.update({ state: 'idle' });
  }

  request(_reason = 'manual', options: { counts?: boolean } = {}): Promise<SyncRunResult> {
    this.queuedCounts ||= options.counts === true;

    if (this.pausedState) {
      return Promise.resolve({
        state: this.pausedState,
        pulled: 0,
        countMismatch: null,
        errors: [],
        skipped: true
      });
    }

    if (!this.inFlight) {
      this.inFlight = this.drain();
    }
    return this.inFlight;
  }

  private async drain(): Promise<SyncRunResult> {
    let result: SyncRunResult;
    try {
      do {
        const counts = this.queuedCounts;
        this.queuedCounts = false;
        result = await this.lock.request('sync', () => this.runOnce(counts));
      } while (this.queuedCounts);
      return result;
    } finally {
      this.inFlight = null;
    }
  }

  private async runOnce(
    counts: boolean,
    recovered = false,
    changedTables: Set<string> = new Set()
  ): Promise<SyncRunResult> {
    const errors: string[] = [];
    let push: PushOutcome | undefined;
    let upload: MediaUploadOutcome | undefined;
    let pulled = 0;
    let countMismatch: Counts | null = null;

    this.update({ state: 'syncing', errors: [] });

    try {
      upload = await uploadPendingMedia(this.db, this.transport);
      errors.push(...upload.errors);
      if (upload.uploaded > 0 || upload.failed > 0) changedTables.add('media_cache');

      push = await pushOutbox(this.db, this.transport, this.now);

      if (push.httpStatus === 401) {
        return this.finish('auth_required', errors, push, upload, 0, null, undefined, [
          ...changedTables
        ]);
      }
      if (push.httpStatus === 403) {
        return this.finish('device_revoked', errors, push, upload, 0, null, undefined, [
          ...changedTables
        ]);
      }
      if (push.httpStatus === 426) {
        return this.finish('upgrade_required', errors, push, upload, 0, null, undefined, [
          ...changedTables
        ]);
      }
      if (push.httpStatus === 410) {
        if (recovered) {
          return this.finish('error', errors, push, upload, 0, null, undefined, [...changedTables]);
        }
        return await this.recover410(errors, push, upload, changedTables);
      }
      if (push.httpStatus !== 200) {
        return this.finish('error', errors, push, upload, 0, null, undefined, [...changedTables]);
      }
      errors.push(...push.errors);
      if (push.sent > 0) {
        changedTables.add('outbox');
        // pushOutbox may advance ack_seq/clock_offset_ms in sync_state.
        changedTables.add('sync_state');
      }
      if (push.renamedDecks.length > 0) changedTables.add('deck');
      if (push.conflicts > 0) changedTables.add('schema_conflict');

      // F 4절 건수 확인: keep `counts=1` on every page of this run. The server
      // only computes counts on the last page (`has_more = false`), so a
      // multi-page sync would otherwise never receive them.
      for (let pageIndex = 0; pageIndex < 1000; pageIndex += 1) {
        const state = await getSyncState(this.db);
        const page = await this.transport.pull({
          since: state.last_server_seq,
          epoch: state.server_epoch,
          protocol: SYNC_PROTOCOL,
          counts
        });

        if (page.status === 401) {
          return this.finish(
            'auth_required',
            errors,
            push,
            upload,
            pulled,
            countMismatch,
            undefined,
            [...changedTables]
          );
        }
        if (page.status === 403) {
          return this.finish(
            'device_revoked',
            errors,
            push,
            upload,
            pulled,
            countMismatch,
            undefined,
            [...changedTables]
          );
        }
        if (page.status === 426) {
          return this.finish(
            'upgrade_required',
            errors,
            push,
            upload,
            pulled,
            countMismatch,
            undefined,
            [...changedTables]
          );
        }
        if (page.status === 410) {
          if (recovered) {
            return this.finish('error', errors, push, upload, pulled, countMismatch, undefined, [
              ...changedTables
            ]);
          }
          return this.recover410(errors, push, upload, changedTables);
        }
        if (page.status !== 200 || !page.body) {
          return this.finish('error', errors, push, upload, pulled, countMismatch, undefined, [
            ...changedTables
          ]);
        }

        const body = page.body;
        const applied = await applyPullPage(this.db, body);
        pulled += applied.applied;
        for (const table of applied.tables) changedTables.add(table);

        if (body.counts && (await this.db.outbox.count()) === 0) {
          const local = await countActiveRows(this.db);
          if (
            local.deck !== body.counts.deck ||
            local.note !== body.counts.note ||
            local.card !== body.counts.card ||
            local.note_tag !== body.counts.note_tag
          ) {
            countMismatch = body.counts;
          }
        }

        if (!body.has_more) break;
      }

      if (this.prefetchEnabled && this.transport.fetchMedia) {
        try {
          const shas = await this.collectQueueMediaShas(this.now());
          const prefetched = await prefetchMedia(
            this.db,
            shas,
            (sha) => this.transport.fetchMedia!(sha),
            this.now()
          );
          if (prefetched.fetched > 0) changedTables.add('media_cache');
        } catch {
          // Prefetch is best effort; learning can proceed without media.
        }
      }

      return this.finish('idle', errors, push, upload, pulled, countMismatch, this.now(), [
        ...changedTables
      ]);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'sync failed');
      return this.finish('offline', errors, push, upload, pulled, countMismatch, undefined, [
        ...changedTables
      ]);
    }
  }

  private async recover410(
    errors: string[],
    push: PushOutcome | undefined,
    upload: MediaUploadOutcome | undefined,
    changedTables: Set<string>
  ): Promise<SyncRunResult> {
    const retry = await pushOutbox(this.db, this.transport, this.now);
    if (retry.httpStatus !== 200) {
      errors.push('410 recovery: pending push failed');
      return this.finish('error', errors, push, upload, 0, null, undefined, [...changedTables]);
    }
    if (retry.sent > 0) {
      changedTables.add('outbox');
      changedTables.add('sync_state');
    }

    await this.db.transaction(
      'rw',
      [
        this.db.settings,
        this.db.deck,
        this.db.note_type,
        this.db.note_type_version,
        this.db.note,
        this.db.card,
        this.db.note_tag,
        this.db.review_log,
        this.db.review_undo,
        this.db.media,
        this.db.sync_state
      ],
      async () => {
        for (const table of SYNCED_TABLES) {
          await this.db.table(table).clear();
        }
        const state = await getSyncState(this.db);
        await this.db.sync_state.put({
          ...state,
          last_server_seq: 0,
          server_epoch: '',
          last_backup_at: null
        });
      }
    );
    for (const table of SYNCED_TABLES) changedTables.add(table);
    changedTables.add('sync_state');

    return this.runOnce(true, true, changedTables);
  }

  private async finish(
    state: SyncEngineState,
    errors: string[],
    push?: PushOutcome,
    upload?: MediaUploadOutcome,
    pulled = 0,
    countMismatch: Counts | null = null,
    syncedAt?: number,
    changedTables: readonly string[] = []
  ): Promise<SyncRunResult> {
    const clockSkewMs = push?.clockSkewMs ?? this.status.clockSkewMs;
    this.update({
      state,
      errors,
      clockSkewMs,
      clockSkewWarning: Math.abs(clockSkewMs) > CLOCK_SKEW_MS,
      countMismatch,
      ...(syncedAt !== undefined ? { lastSyncedAt: syncedAt } : {})
    });
    await this.refreshPending();
    const tables = [...new Set(changedTables)];
    if (tables.length > 0) this.bus?.emit(tables, 'sync');

    return {
      state,
      pulled,
      upload,
      push,
      countMismatch,
      errors,
      skipped: false
    };
  }

  private async refreshPending(): Promise<void> {
    const [pending, mediaPending] = await Promise.all([
      this.db.outbox.count(),
      this.db.media_cache.where('uploaded').equals(0).count()
    ]);
    this.update({ pending, mediaPending });
  }

  private update(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of [...this.listeners]) listener(this.getStatus());
  }
}
