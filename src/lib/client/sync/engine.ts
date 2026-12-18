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
import type { PullPage, SyncTransport } from './protocol.js';
import { discardPendingForNewDevice, restoreLocalCopy, snapshotLocalCopy } from '../session.js';
import type { SyncCounts } from '../../shared/schema/sync.js';
import { CLOCK_SKEW_MS } from '../../shared/limits.js';
import { SYNC_PROTOCOL } from './protocol.js';
import { dayKey } from '../../core/time/day.js';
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

/** Raw note/media rows received so far in the current pull run (P01 progress). */
export interface PullProgress {
  notes: number;
  media: number;
}

export interface SyncStatus {
  state: SyncEngineState;
  pending: number;
  mediaPending: number;
  clockSkewMs: number;
  clockSkewWarning: boolean;
  countMismatch: Counts | null;
  pullProgress: PullProgress | null;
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

/** Schedules background work when the main thread is idle (F 2절). */
export type PrefetchScheduler = (task: () => Promise<void>) => () => void;

export interface SyncEngineOptions {
  db: DimsDB;
  transport: SyncTransport;
  lock?: SyncLock;
  bus?: LocalBus;
  now?: () => number;
  collectQueueMediaShas?: (now: number) => Promise<string[]>;
  prefetch?: boolean;
  /** Overrides the default idle scheduler for background media prefetch. */
  schedulePrefetch?: PrefetchScheduler;
  /** Overrides the yield used between background prefetch read chunks. */
  yieldToMain?: () => Promise<void>;
  /** Test seam for applying a fetched reset page; defaults to applyPullPage. */
  applyPage?: (db: DimsDB, page: PullPage) => Promise<{ applied: number; tables: string[] }>;
}

const PREFETCH_SIGNATURE_KEY = 'dims.prefetch-signature';

function readPrefetchSignature(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(PREFETCH_SIGNATURE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writePrefetchSignature(signature: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PREFETCH_SIGNATURE_KEY, signature);
  } catch {
    // Storage can be unavailable; the next sync simply prefetches again.
  }
}

function defaultSchedulePrefetch(task: () => Promise<void>): () => void {
  const runtime = globalThis as typeof globalThis & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof runtime.requestIdleCallback === 'function') {
    const handle = runtime.requestIdleCallback(
      () => {
        void task();
      },
      { timeout: 2000 }
    );
    return () => runtime.cancelIdleCallback?.(handle);
  }
  const handle = setTimeout(() => {
    void task();
  }, 0);
  return () => clearTimeout(handle);
}

function defaultYieldToMain(): Promise<void> {
  if (typeof MessageChannel === 'undefined') {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

type Listener = (status: SyncStatus) => void;

export class SyncEngine {
  private readonly db: DimsDB;
  private readonly transport: SyncTransport;
  private readonly lock: SyncLock;
  private readonly bus: LocalBus | undefined;
  private readonly now: () => number;
  private readonly collectQueueMediaShas: ((now: number) => Promise<string[]>) | undefined;
  private readonly schedulePrefetch: PrefetchScheduler;
  private readonly yieldToMain: () => Promise<void>;
  private readonly prefetchEnabled: boolean;
  private readonly applyPage: SyncEngineOptions['applyPage'] &
    ((db: DimsDB, page: PullPage) => Promise<{ applied: number; tables: string[] }>);
  private readonly listeners = new Set<Listener>();

  private queuedCounts = false;
  private inFlight: Promise<SyncRunResult> | null = null;
  private resetting = false;
  private prefetchGeneration = 0;
  private cancelScheduledPrefetch: (() => void) | null = null;
  private prefetchAbort: AbortController | null = null;
  private pausedState: SyncEngineState | null = null;
  private pendingRefreshSeq = 0;
  private status: SyncStatus = {
    state: 'idle',
    pending: 0,
    mediaPending: 0,
    clockSkewMs: 0,
    clockSkewWarning: false,
    countMismatch: null,
    pullProgress: null,
    errors: [],
    lastSyncedAt: null
  };

  constructor(options: SyncEngineOptions) {
    this.db = options.db;
    this.transport = options.transport;
    this.lock = options.lock ?? navigatorLock();
    this.bus = options.bus;
    this.now = options.now ?? Date.now;
    this.collectQueueMediaShas = options.collectQueueMediaShas;
    this.schedulePrefetch = options.schedulePrefetch ?? defaultSchedulePrefetch;
    this.yieldToMain = options.yieldToMain ?? defaultYieldToMain;
    this.prefetchEnabled = options.prefetch ?? true;
    this.applyPage = options.applyPage ?? ((db, page) => applyPullPage(db, page));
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
    this.cancelPrefetch();
    this.pausedState = 'device_changed';
    this.update({ state: 'device_changed' });
  }

  resume(): void {
    this.pausedState = null;
    this.update({ state: 'idle' });
  }

  request(_reason = 'manual', options: { counts?: boolean } = {}): Promise<SyncRunResult> {
    if (this.resetting) {
      return Promise.resolve({
        state: this.pausedState ?? 'syncing',
        pulled: 0,
        countMismatch: null,
        errors: [],
        skipped: true
      });
    }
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

  /**
   * F 6절 "이 기기 초기화": fetch the full pull into memory first, then clear
   * and apply it under the shared sync lock. A server failure never clears the
   * local copy; an apply failure restores the snapshot and publishes the
   * restored tables/pending/status to subscribers (F1·F2).
   */
  async resetLocalCopy(): Promise<SyncRunResult> {
    this.resetting = true;
    this.cancelPrefetch();
    try {
      return await this.lock.request('sync', () => this.resetLocalCopyLocked());
    } finally {
      this.resetting = false;
    }
  }

  private async resetLocalCopyLocked(): Promise<SyncRunResult> {
    this.cancelPrefetch();
    const previousPaused = this.pausedState;
    const errors: string[] = [];
    this.update({ state: 'syncing', errors: [] });

    const pages: PullPage[] = [];
    try {
      const state = await getSyncState(this.db);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        pages.length = 0;
        let since = 0;
        let epoch = state.server_epoch;
        let fullPurgeSeq: number | undefined;
        let restart = false;
        for (let pageIndex = 0; pageIndex < 1000; pageIndex += 1) {
          const page = await this.transport.pull({
            since,
            epoch,
            protocol: SYNC_PROTOCOL,
            counts: true,
            ...(since > 0 && fullPurgeSeq !== undefined ? { full_purge_seq: fullPurgeSeq } : {})
          });
          if (page.status === 401) {
            errors.push('reset pull: HTTP 401');
            return await this.failResetBeforeClear('auth_required', errors, previousPaused);
          }
          if (page.status === 403) {
            errors.push('reset pull: HTTP 403');
            return await this.failResetBeforeClear('device_revoked', errors, previousPaused);
          }
          if (page.status === 426) {
            errors.push('reset pull: HTTP 426');
            return await this.failResetBeforeClear('upgrade_required', errors, previousPaused);
          }
          if (page.status === 410) {
            if (attempt === 0) {
              restart = true;
              break;
            }
            errors.push('reset pull: HTTP 410');
            return await this.failResetBeforeClear('error', errors, previousPaused);
          }
          if (page.status !== 200 || !page.body) {
            errors.push(`reset pull: HTTP ${page.status}`);
            return await this.failResetBeforeClear('error', errors, previousPaused);
          }
          const body = page.body;
          pages.push(body);
          if (fullPurgeSeq === undefined && body.purged_through_seq !== undefined) {
            fullPurgeSeq = body.purged_through_seq;
          }
          epoch = body.epoch || epoch;
          const nextSince = Math.max(body.next_since ?? 0, 0);
          if (body.has_more && nextSince <= since) {
            errors.push('reset pull: cursor did not advance');
            return await this.failResetBeforeClear('error', errors, previousPaused);
          }
          since = Math.max(since, nextSince);
          if (!body.has_more) break;
        }
        if (!restart) break;
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'reset pull failed');
      return await this.failResetBeforeClear('offline', errors, previousPaused);
    }

    const snapshot = await snapshotLocalCopy(this.db);
    try {
      await discardPendingForNewDevice(this.db);
      let pulled = 0;
      const changedTables = new Set<string>();
      let lastCounts: SyncCounts | undefined;
      for (const page of pages) {
        const applied = await this.applyPage(this.db, page);
        pulled += applied.applied;
        for (const table of applied.tables) changedTables.add(table);
        if (page.counts) lastCounts = page.counts;
      }

      let countMismatch: Counts | null = null;
      if (lastCounts && (await this.db.outbox.count()) === 0) {
        const local = await countActiveRows(this.db);
        if (
          local.deck !== lastCounts.deck ||
          local.note !== lastCounts.note ||
          local.card !== lastCounts.card ||
          local.note_tag !== lastCounts.note_tag
        ) {
          countMismatch = lastCounts;
        }
      }

      this.pausedState = null;
      this.update({ state: 'idle', errors: [], countMismatch, lastSyncedAt: this.now() });
      await this.refreshPending();
      this.bus?.emit(
        [
          ...new Set([
            ...SYNCED_TABLES,
            'outbox',
            'media_cache',
            'schema_inbox',
            'schema_conflict',
            'sync_state',
            ...changedTables
          ])
        ],
        'sync'
      );
      this.scheduleBackgroundPrefetch();
      return { state: 'idle', pulled, countMismatch, errors: [], skipped: false };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'reset apply failed');
      await restoreLocalCopy(this.db, snapshot);
      this.pausedState = previousPaused;
      const nextState = previousPaused ?? 'error';
      this.update({ state: nextState, errors });
      await this.refreshPending();
      this.bus?.emit(
        [
          ...SYNCED_TABLES,
          'outbox',
          'media_cache',
          'schema_inbox',
          'schema_conflict',
          'sync_state'
        ],
        'sync'
      );
      return { state: nextState, pulled: 0, countMismatch: null, errors, skipped: false };
    }
  }

  private async failResetBeforeClear(
    state: SyncEngineState,
    errors: string[],
    previousPaused: SyncEngineState | null
  ): Promise<SyncRunResult> {
    this.pausedState = previousPaused;
    const nextState = previousPaused ?? state;
    this.update({ state: nextState, errors });
    await this.refreshPending();
    this.bus?.emit(
      [...SYNCED_TABLES, 'outbox', 'media_cache', 'schema_inbox', 'schema_conflict', 'sync_state'],
      'sync'
    );
    return { state: nextState, pulled: 0, countMismatch: null, errors, skipped: false };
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
    this.cancelPrefetch();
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
      this.update({ pullProgress: { notes: 0, media: 0 } });
      let fullPull = false;
      let fullPurgeSeq: number | undefined;
      for (let pageIndex = 0; pageIndex < 1000; pageIndex += 1) {
        const state = await getSyncState(this.db);
        if (pageIndex === 0) fullPull = state.last_server_seq === 0;
        const page = await this.transport.pull({
          since: state.last_server_seq,
          epoch: state.server_epoch,
          protocol: SYNC_PROTOCOL,
          counts,
          ...(fullPull && state.last_server_seq > 0 && fullPurgeSeq !== undefined
            ? { full_purge_seq: fullPurgeSeq }
            : {})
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
        if (fullPull && fullPurgeSeq === undefined && body.purged_through_seq !== undefined) {
          fullPurgeSeq = body.purged_through_seq;
        }
        const progress = this.status.pullProgress ?? { notes: 0, media: 0 };
        this.update({
          pullProgress: {
            notes: progress.notes + (body.rows.note?.length ?? 0),
            media: progress.media + (body.rows.media?.length ?? 0)
          }
        });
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

      const finished = await this.finish(
        'idle',
        errors,
        push,
        upload,
        pulled,
        countMismatch,
        this.now(),
        [...changedTables]
      );
      if (finished.state === 'idle') this.scheduleBackgroundPrefetch();
      return finished;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'sync failed');
      return this.finish('offline', errors, push, upload, pulled, countMismatch, undefined, [
        ...changedTables
      ]);
    }
  }

  /** Cancels pending/running background prefetch (new sync, reset, pause). */
  private cancelPrefetch(): void {
    this.prefetchGeneration += 1;
    const cancel = this.cancelScheduledPrefetch;
    this.cancelScheduledPrefetch = null;
    cancel?.();
    const abort = this.prefetchAbort;
    this.prefetchAbort = null;
    abort?.abort();
  }

  private scheduleBackgroundPrefetch(): void {
    const fetchMedia = this.transport.fetchMedia;
    if (!this.prefetchEnabled || !fetchMedia) return;
    this.cancelPrefetch();
    const generation = this.prefetchGeneration;
    let cancelled = false;
    const cancel = this.schedulePrefetch(async () => {
      if (cancelled) return;
      this.cancelScheduledPrefetch = null;
      await this.runBackgroundPrefetch(generation, fetchMedia);
    });
    this.cancelScheduledPrefetch = () => {
      cancelled = true;
      cancel();
    };
  }

  private async runBackgroundPrefetch(
    generation: number,
    fetchMedia: (sha256: string) => Promise<{ blob: Blob; mime: string } | null>
  ): Promise<void> {
    const abort = new AbortController();
    this.prefetchAbort = abort;
    try {
      const now = this.now();
      const [state, settingsRow] = await Promise.all([
        getSyncState(this.db),
        this.db.settings.get('singleton')
      ]);
      if (abort.signal.aborted || generation !== this.prefetchGeneration) return;
      const day = settingsRow ? dayKey(now, settingsRow.timezone, settingsRow.day_start_hour) : '';
      const bucket = Math.floor(now / (10 * 60_000));
      const signature = [
        state.device_id,
        day,
        bucket,
        state.last_server_seq,
        state.next_device_seq,
        state.ack_seq
      ].join('|');
      if (readPrefetchSignature() === signature) return;

      const shas = this.collectQueueMediaShas
        ? await this.collectQueueMediaShas(now)
        : await collectTodayQueueMediaShas(this.db, now, 1, {
            signal: abort.signal,
            yieldTo: this.yieldToMain
          });
      if (abort.signal.aborted || generation !== this.prefetchGeneration) return;
      const prefetched = await prefetchMedia(
        this.db,
        shas,
        (sha) => fetchMedia(sha),
        now,
        undefined,
        { signal: abort.signal, yieldTo: this.yieldToMain }
      );
      if (abort.signal.aborted || generation !== this.prefetchGeneration) return;
      if (prefetched.fetched > 0) this.bus?.emit(['media_cache'], 'sync');
      // Failed files are retried on the next successful sync (F 2절), so the
      // signature only remembers a clean attempt.
      if (prefetched.failed === 0) writePrefetchSignature(signature);
    } catch {
      // Prefetch is best effort; learning can proceed without media.
    } finally {
      if (this.prefetchAbort === abort) this.prefetchAbort = null;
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
      pullProgress: null,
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

  /**
   * Re-reads the local outbox and pending media counts (C1). Local writes call
   * this immediately so offline changes are visible without waiting for sync.
   */
  async refreshPending(): Promise<void> {
    const seq = ++this.pendingRefreshSeq;
    const [pending, mediaPending] = await Promise.all([
      this.db.outbox.count(),
      this.db.media_cache.where('uploaded').equals(0).count()
    ]);
    if (seq !== this.pendingRefreshSeq) return;
    this.update({ pending, mediaPending });
  }

  private update(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of [...this.listeners]) listener(this.getStatus());
  }
}
