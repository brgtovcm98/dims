/** Common service call context (I 5절). */
import type { AppDatabase } from '../db/client.js';

export interface ServiceContext {
  db: AppDatabase;
  /** UTC milliseconds; services never read the clock themselves. */
  now: number;
  actor: 'ui' | 'mcp' | 'sync';
  deviceId?: string | null;
  tokenId?: string | null;
}
