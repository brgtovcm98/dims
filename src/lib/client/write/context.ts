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
