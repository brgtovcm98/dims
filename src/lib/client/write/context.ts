import type { DimsDB } from '../db/dexie.js';
import type { LocalWrite } from './local-write.js';

export interface ClientStore {
  db: DimsDB;
  write: LocalWrite;
  now: () => number;
}

export function createClientStore(
  db: DimsDB,
  write: LocalWrite,
  now: () => number = Date.now
): ClientStore {
  return { db, write, now };
}

/** FNV-1a 32-bit over `sort_text`; M4 import must use the same helper. */
export function checksumOf(sortText: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < sortText.length; index += 1) {
    hash ^= sortText.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash | 0;
}
