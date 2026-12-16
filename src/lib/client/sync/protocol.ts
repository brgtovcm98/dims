/**
 * Sync wire format (F 4절).
 *
 * Every type and constant comes from `shared/schema/sync.ts` and
 * `shared/limits.ts` — the server's zod schemas are the single source of
 * truth, so the client and the server cannot drift apart. `contract.test.ts`
 * re-validates the payloads the client actually produces against those
 * schemas.
 */
import type {
  PullResponse,
  PushRequest,
  PushResponse,
  SyncCounts,
  SyncOp,
  SyncOpResult,
  SyncTable
} from '../../shared/schema/sync.js';
import { SYNC_PROTOCOL, SYNC_PUSH_MAX_OPS } from '../../shared/limits.js';

export { SYNC_PROTOCOL };
export type {
  PullResponse,
  PushRequest,
  PushResponse,
  SyncCounts,
  SyncOp,
  SyncOpResult,
  SyncTable
};

/** F 4절: at most 500 operations in one push request. */
export const PUSH_BATCH_SIZE = SYNC_PUSH_MAX_OPS;

/**
 * One pull page as the client stores it. The server always fills every
 * table key, but pages stay defensible when a key is missing.
 */
export interface PullPage extends Omit<PullResponse, 'rows'> {
  rows: Partial<PullResponse['rows']>;
}

export interface PullParams {
  since: number;
  epoch: string;
  protocol: number;
  counts: boolean;
  /** Full-pull continuation watermark (F 4절); omitted on incremental pulls. */
  full_purge_seq?: number;
}

/** `POST /api/v1/media` response: the stored media row summary (I 5절). */
export interface MediaUploadResponse {
  sha256: string;
  mime: string;
  size: number;
  created: boolean;
}

export interface TransportResult<T> {
  status: number;
  body: T | null;
}

export interface SyncTransport {
  push(request: PushRequest): Promise<TransportResult<PushResponse>>;
  pull(params: PullParams): Promise<TransportResult<PullPage>>;
  uploadMedia(input: {
    sha256: string;
    mime: string;
    blob: Blob;
  }): Promise<TransportResult<MediaUploadResponse>>;
  fetchMedia?(sha256: string): Promise<{ blob: Blob; mime: string } | null>;
}

export interface SyncErrorBody {
  error?: string;
  code?: string;
  message?: string;
}
