/** Client store for the note screens (local copy + single write path). */
import { getDimsDB } from '../../client/db/dexie.js';
import { createClientStore, type ClientStore } from '../../client/write/context.js';
import { createLocalWrite } from '../../client/write/local-write.js';

let cached: ClientStore | null = null;

export function getNoteScreenStore(): ClientStore {
  if (!cached) {
    const db = getDimsDB();
    cached = createClientStore(db, createLocalWrite(db));
  }
  return cached;
}

/** Test/integration override. */
export function setNoteScreenStore(store: ClientStore | null): void {
  cached = store;
}
