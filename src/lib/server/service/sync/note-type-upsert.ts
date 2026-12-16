/** Sync `upsert note_type` handler (F 5절, D 1절). */
import { eq } from 'drizzle-orm';
import { builtinNoteType } from '../../../core/notetype/builtins.js';
import { validateNoteTypeDefinition } from '../../../core/notetype/index.js';
import { nextServerSeq } from '../../db/seq.js';
import { noteType, noteTypeVersion } from '../../db/schema.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import type { NoteTypePayload, NoteTypeVersionPayload } from '../../../shared/schema/sync.js';
import { stableJson } from '../notetypes/index.js';
import { lwwOf } from './entity-shared.js';
import type { OpResult, SyncContext } from './types.js';
import type { SyncExecutor } from './cascade.js';
import { incomingWins } from './util.js';

type ExistingNoteType = typeof noteType.$inferSelect;
type ExistingVersion = typeof noteTypeVersion.$inferSelect;

export interface NoteTypeUpdateState {
  archivedAt: number | null;
  pointerWins: boolean;
  metadataWins: boolean;
}

/** Computes archived/pointer/LWW outcomes before any note_type rows are written. */
export function decideNoteTypeUpdate(
  existingType:
    | Pick<ExistingNoteType, 'updatedAt' | 'deviceId' | 'currentVersionId' | 'archivedAt'>
    | undefined,
  versionId: string,
  isNewVersion: boolean,
  incoming: { updatedAt: number; deviceId: string | null },
  payloadArchivedAt: number | null
): NoteTypeUpdateState {
  // F 5절: a delayed edit never makes a stored (archived) type public again.
  const archivedAt =
    existingType && existingType.archivedAt !== null ? existingType.archivedAt : payloadArchivedAt;
  // Only a newly created immutable version can move the current pointer.
  // Replayed/metadata-only upserts carry an existing version and must not
  // roll the pointer back (e.g. a stale device renaming after another device
  // saved v2).
  const pointerWins =
    existingType !== undefined &&
    isNewVersion &&
    (incoming.updatedAt > existingType.updatedAt ||
      (incoming.updatedAt === existingType.updatedAt &&
        versionId > (existingType.currentVersionId ?? '')));
  const metadataWins = existingType !== undefined && incomingWins(incoming, lwwOf(existingType));
  return { archivedAt, pointerWins, metadataWins };
}

function validateNoteTypePayload(
  payload: NoteTypePayload
): { ok: true; version: NoteTypeVersionPayload } | { ok: false; result: OpResult } {
  const version = payload.version ?? payload.note_type_version;
  if (!version) {
    return { ok: false, result: { status: 'rejected', reason: 'invalid_input' } };
  }
  if (version.type_id !== payload.id) {
    return { ok: false, result: { status: 'rejected', reason: 'invalid_input' } };
  }

  // Built-in note types are read-only (D 1절): a sync upsert may only repeat
  // the exact built-in definition; any name, definition or pointer change is
  // rejected as `builtin_read_only`.
  const builtin = builtinNoteType(payload.id);
  if (builtin) {
    const same =
      payload.name === builtin.name &&
      version.id === builtin.versionId &&
      stableJson(version.definition) === stableJson(builtin.definition) &&
      (payload.current_version_id ?? version.id) === builtin.versionId;
    return same
      ? { ok: true, version }
      : { ok: false, result: { status: 'rejected', reason: 'builtin_read_only' } };
  }

  const validation = validateNoteTypeDefinition(version.definition as NoteTypeDefinition);
  if (validation.errors.length > 0) {
    return {
      ok: false,
      result: { status: 'rejected', reason: `invalid_definition:${validation.errors[0].code}` }
    };
  }
  return { ok: true, version };
}

function checkExistingVersion(
  existingVersion: ExistingVersion | undefined,
  version: NoteTypeVersionPayload
): OpResult | null {
  if (!existingVersion) return null;
  // Same-content check with sorted keys: a definition that only differs in
  // key order is the same definition.
  const same =
    existingVersion.typeId === version.type_id &&
    stableJson(existingVersion.definition) === stableJson(version.definition);
  if (same) return null;
  return {
    status: 'rejected',
    reason: 'version_conflict',
    rejection: { reason: 'version_conflict', serverVersionId: existingVersion.id }
  };
}

function writeNewNoteTypeAndVersion(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NoteTypePayload,
  version: NoteTypeVersionPayload,
  existingType: ExistingNoteType | undefined,
  existingVersion: ExistingVersion | undefined,
  archivedAt: number | null
): void {
  if (!existingType) {
    tx.insert(noteType)
      .values({
        id: payload.id,
        name: payload.name,
        currentVersionId: null,
        archivedAt,
        createdAt: payload.created_at,
        updatedAt: payload.updated_at,
        deletedAt: payload.deleted_at ?? null,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .run();
  }

  if (!existingVersion) {
    tx.insert(noteTypeVersion)
      .values({
        id: version.id,
        typeId: version.type_id,
        parentId: version.parent_id ?? null,
        definition: version.definition as NoteTypeDefinition,
        createdAt: version.created_at,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .run();
  }
}

function updateNoteTypePointer(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NoteTypePayload,
  version: NoteTypeVersionPayload,
  existingType: ExistingNoteType | undefined,
  state: NoteTypeUpdateState
): void {
  if (existingType && (state.pointerWins || state.metadataWins)) {
    tx.update(noteType)
      .set({
        name: payload.name,
        currentVersionId: state.pointerWins ? version.id : existingType.currentVersionId,
        archivedAt: state.archivedAt,
        updatedAt: payload.updated_at,
        deletedAt: payload.deleted_at ?? null,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(noteType.id, payload.id))
      .run();
  } else if (!existingType) {
    tx.update(noteType)
      .set({
        currentVersionId: version.id,
        deviceId: ctx.deviceId,
        serverSeq: nextServerSeq(tx)
      })
      .where(eq(noteType.id, payload.id))
      .run();
  }
}

export function handleNoteTypeUpsert(
  tx: SyncExecutor,
  ctx: SyncContext,
  payload: NoteTypePayload
): OpResult {
  const validated = validateNoteTypePayload(payload);
  if (!validated.ok) return validated.result;
  const { version } = validated;

  const existingVersion = tx
    .select()
    .from(noteTypeVersion)
    .where(eq(noteTypeVersion.id, version.id))
    .get();
  const versionConflict = checkExistingVersion(existingVersion, version);
  if (versionConflict) return versionConflict;

  const existingType = tx.select().from(noteType).where(eq(noteType.id, payload.id)).get();
  const state = decideNoteTypeUpdate(
    existingType,
    version.id,
    !existingVersion,
    { updatedAt: payload.updated_at, deviceId: ctx.deviceId },
    payload.archived_at ?? null
  );

  writeNewNoteTypeAndVersion(
    tx,
    ctx,
    payload,
    version,
    existingType,
    existingVersion,
    state.archivedAt
  );
  updateNoteTypePointer(tx, ctx, payload, version, existingType, state);
  return { status: 'applied' };
}
