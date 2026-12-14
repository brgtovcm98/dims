/** Shared types for the sync service (F 4~5절, I 5절). */
import type { AppDatabase } from '../../db/client.js';
import type { SyncOpStatus } from '../../../shared/schema/sync.js';

export interface SyncContext {
  db: AppDatabase;
  now: number;
  /** Always the device resolved from the session, never a body value. */
  deviceId: string;
}

export interface OpResult {
  status: SyncOpStatus;
  reason?: string;
  card_ids?: string[];
  renamed_to?: string;
  /** Store the rejection so a resend returns the same reason (F 4절). */
  rejection?: {
    reason: string;
    noteId?: string | null;
    serverVersionId?: string | null;
  };
}

export interface PreparedNote {
  cards: Array<{ id: string; templateId: string | null; cardOrd: number }>;
  sortText: string;
  checksum: number;
}

export interface PreparedOps {
  notes: Map<number, PreparedNote>;
}
