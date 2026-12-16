/** Shared test fixtures for the client M2 tests (not part of the app bundle). */
import type { DimsDB } from '../db/dexie.js';
import { createDimsDB } from '../db/dexie.js';
import { defaultSettingsRow, INITIAL_SYNC_STATE } from '../db/mappers.js';
import { BUILTIN_NOTE_TYPES } from '../../core/notetype/index.js';
import { createClientStore, type ClientStore } from '../write/context.js';
import { createLocalWrite } from '../write/local-write.js';
import type { LocalBus } from '../bus.js';
import type {
  MediaUploadResponse,
  PullPage,
  PullParams,
  PushRequest,
  PushResponse,
  SyncTransport,
  TransportResult
} from '../sync/protocol.js';

let counter = 0;

export async function createTestDb(): Promise<DimsDB> {
  counter += 1;
  const db = createDimsDB(`dims-test-${Date.now()}-${counter}`);
  await db.open();
  return db;
}

export async function seedBuiltinData(db: DimsDB, now = 1_700_000_000_000): Promise<void> {
  await db.settings.put(defaultSettingsRow(now));
  await db.sync_state.put({ ...INITIAL_SYNC_STATE, device_id: 'device-a' });
  await db.deck.put({
    id: 'deck-1',
    group_name: 'Group',
    name: 'Deck',
    description: '',
    created_at: now,
    updated_at: now,
    deleted_at: null,
    device_id: 'device-a',
    server_seq: 1
  });

  for (const type of BUILTIN_NOTE_TYPES) {
    await db.note_type.put({
      id: type.id,
      name: type.name,
      current_version_id: type.versionId,
      archived_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 1
    });
    await db.note_type_version.put({
      id: type.versionId,
      type_id: type.id,
      parent_id: null,
      definition: type.definition,
      created_at: now,
      device_id: 'device-a',
      server_seq: 1
    });
  }
}

export function createTestStore(db: DimsDB, now: () => number, bus?: LocalBus): ClientStore {
  const write = createLocalWrite(db, { bus, now });
  return createClientStore(db, write, now);
}

export interface FakeServerOptions {
  now?: () => number;
  pushStatus?: number;
  pullStatus?: number;
  counts?: PullPage['counts'];
  dropNextPushResponse?: boolean;
  failMedia?: boolean;
  pullStatuses?: number[];
}

export class FakeSyncServer implements SyncTransport {
  pushes: PushRequest[] = [];
  pulls: PullParams[] = [];
  mediaUploads: string[] = [];
  order: string[] = [];
  applied = new Map<string, string>();
  pages: PullPage[] = [];
  fetchMedia?: SyncTransport['fetchMedia'];
  private options: FakeServerOptions;

  constructor(options: FakeServerOptions = {}) {
    this.options = options;
  }

  setPushStatus(status: number): void {
    this.options.pushStatus = status;
  }

  setPullStatus(status: number): void {
    this.options.pullStatus = status;
  }

  async push(request: PushRequest): Promise<TransportResult<PushResponse>> {
    this.order.push('push');
    this.pushes.push(request);
    if (this.options.pushStatus && this.options.pushStatus !== 200) {
      return { status: this.options.pushStatus, body: null };
    }

    const results = request.ops.map((op) => {
      const key = `${request.device_id}:${op.device_seq}`;
      const previous = this.applied.get(key);
      if (previous) {
        return { device_seq: op.device_seq, status: 'duplicate' as const };
      }
      this.applied.set(key, op.kind);
      return { device_seq: op.device_seq, status: 'applied' as const };
    });

    if (this.options.dropNextPushResponse) {
      this.options.dropNextPushResponse = false;
      throw new Error('network lost after the server applied the batch');
    }

    return {
      status: 200,
      body: {
        applied_through: request.ops.at(-1)?.device_seq ?? request.ack_seq,
        server_time: (this.options.now ?? Date.now)(),
        results
      }
    };
  }

  async pull(params: PullParams): Promise<TransportResult<PullPage>> {
    this.order.push('pull');
    this.pulls.push(params);
    const queuedStatus = this.options.pullStatuses?.shift();
    if (queuedStatus && queuedStatus !== 200) {
      return { status: queuedStatus, body: null };
    }
    if (this.options.pullStatus && this.options.pullStatus !== 200) {
      return { status: this.options.pullStatus, body: null };
    }
    if (this.pages.length > 0) {
      return { status: 200, body: this.pages.shift()! };
    }
    return {
      status: 200,
      body: {
        epoch: 'epoch-1',
        last_backup_at: null,
        server_time: (this.options.now ?? Date.now)(),
        next_since: 0,
        has_more: false,
        rows: {},
        counts: this.options.counts
      }
    };
  }

  async uploadMedia(input: {
    sha256: string;
    mime: string;
    blob: Blob;
  }): Promise<TransportResult<MediaUploadResponse>> {
    this.order.push('media');
    if (this.options.failMedia) {
      return { status: 500, body: null };
    }
    this.mediaUploads.push(input.sha256);
    return {
      status: 200,
      body: {
        sha256: input.sha256,
        mime: input.mime,
        size: input.blob.size,
        created: true
      }
    };
  }
}

export interface ManualTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  advance(ms: number): void;
  pending(): number;
}

export function createManualTimers(): ManualTimers {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, { at: number; callback: () => void }>();

  return {
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      tasks.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      tasks.delete(handle as number);
    },
    advance(ms) {
      now += ms;
      for (const [id, task] of [...tasks].sort((a, b) => a[1].at - b[1].at)) {
        if (task.at <= now) {
          tasks.delete(id);
          task.callback();
        }
      }
    },
    pending() {
      return tasks.size;
    }
  };
}
