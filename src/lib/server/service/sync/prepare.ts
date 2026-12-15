/**
 * Async work that must run before a synchronously processed op (I 4절:
 * no `await` inside a better-sqlite3 transaction). Only card generation needs
 * Web Crypto here, and it depends on the note payload plus the note type
 * version definition currently stored in the database. Push prepares each note
 * op right before its transaction so a preceding `note_type` upsert in the same
 * batch is already visible (F 5절).
 */
import { eq } from 'drizzle-orm';
import { computeCards, extractSortText } from '../../../core/cardgen/index.js';
import { checksum } from '../../../core/text/normalize.js';
import type { AppDatabase } from '../../db/client.js';
import { noteTypeVersion } from '../../db/schema.js';
import type { SyncOp } from '../../../shared/schema/sync.js';
import { notePayloadSchema } from '../../../shared/schema/sync.js';
import type { PreparedNote } from './types.js';

export async function prepareNote(db: AppDatabase, op: SyncOp): Promise<PreparedNote | undefined> {
  if (op.kind !== 'upsert' || op.entity !== 'note') return undefined;

  const payload = notePayloadSchema.safeParse(op.payload);
  if (!payload.success) return undefined;

  const version = db
    .select()
    .from(noteTypeVersion)
    .where(eq(noteTypeVersion.id, payload.data.version_id))
    .get();
  if (!version) return undefined;

  try {
    const cards = await computeCards(
      { id: payload.data.id, notetype: payload.data.notetype, fields: payload.data.fields },
      { id: version.id, typeId: version.typeId, definition: version.definition }
    );
    // I 5절: the server recalculates `sort_text` and `checksum` with the
    // same `core/text` functions; client-supplied values are never trusted.
    const sortText = extractSortText(
      { id: payload.data.id, notetype: payload.data.notetype, fields: payload.data.fields },
      { id: version.id, typeId: version.typeId, definition: version.definition }
    );
    const noteChecksum = await checksum(sortText);

    return {
      cards: cards.map((computed) => ({
        id: computed.id,
        templateId: computed.templateId,
        cardOrd: computed.cardOrd
      })),
      sortText,
      checksum: noteChecksum
    };
  } catch {
    // The handler answers `cardgen_failed`; a malformed definition must not
    // take down the whole push request.
    return undefined;
  }
}

export async function prepareOps(
  db: AppDatabase,
  ops: readonly SyncOp[]
): Promise<Map<number, PreparedNote>> {
  const prepared = new Map<number, PreparedNote>();
  for (const op of ops) {
    const note = await prepareNote(db, op);
    if (note) prepared.set(op.device_seq, note);
  }
  return prepared;
}
