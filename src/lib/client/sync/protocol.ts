/**
 * Sync wire format (F 4절).
 *
 * The server side is being built in parallel; these names follow the document
 * literally (`protocol`, `device_id`, `ack_seq`, `ops`, `results`, `card_ids`,
 * `renamed_to`, `epoch`, `last_backup_at`, `has_more`, `counts`). Any mismatch
 * is listed in the task report for integration.
 */
import type { OutboxKind, SyncEntity } from '../db/tables.js';

export const SYNC_PROTOCOL = 2;
export const PUSH_BATCH_SIZE = 500;

export interface WireOp {
  device_seq: number;
  kind: OutboxKind;
  entity: SyncEntity;
  entity_id: string;
  payload: Record<string, unknown>;
  client_time: number;
}

export interface PushRequest {
  protocol: number;
  device_id: string;
  ack_seq: number;
  ops: WireOp[];
}

export type PushOpStatus = 'applied' | 'duplicate' | 'conflict_resolved' | 'rejected';

export interface PushOpResult {
  device_seq: number;
  status: PushOpStatus;
  reason?: string;
  /** Note upserts: the final card ids decided by the server. */
  card_ids?: string[];
  /** Deck name collision: the name the server stored. */
  renamed_to?: string;
}

export interface PushResponse {
  applied_seq: number;
  server_time: number;
  results: PushOpResult[];
}

export interface PullParams {
  since: number;
  epoch: string;
  protocol: number;
  counts: boolean;
}

export interface PullResponse {
  epoch: string;
  last_backup_at: number | null;
  server_time: number;
  has_more: boolean;
  /** `last_server_seq` is optional; row `server_seq` values are also scanned. */
  last_server_seq?: number;
  rows: Partial<Record<SyncEntity, Record<string, unknown>[]>>;
  counts?: { deck: number; note: number; card: number; note_tag: number };
}

export interface MediaUploadResponse {
  ok: boolean;
  sha256?: string;
}

export interface TransportResult<T> {
  status: number;
  body: T | null;
}

export interface SyncTransport {
  push(request: PushRequest): Promise<TransportResult<PushResponse>>;
  pull(params: PullParams): Promise<TransportResult<PullResponse>>;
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
