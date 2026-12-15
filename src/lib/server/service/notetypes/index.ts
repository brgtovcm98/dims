/**
 * Note type writes (I 5절 notetypes, F 5절 "사용자 정의 유형의 동기화").
 *
 * One upsert carries the whole `note_type_version` and is validated/stored in
 * the same transaction. Versions are immutable: the same id with different
 * content is rejected. The current pointer uses LWW; equal timestamps choose
 * the lexicographically greatest version id.
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import { builtinNoteType } from '../../../core/notetype/builtins.js';
import {
  toStoredNoteTypeDefinition,
  validateNoteTypeDefinition
} from '../../../core/notetype/validate.js';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import type { DbExecutor } from '../../db/client.js';
import { noteType, noteTypeVersion } from '../../db/schema.js';
import { nextServerSeq } from '../../db/seq.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';

export interface NoteTypeUpsertInput {
  noteType: {
    id: string;
    name: string;
    currentVersionId?: string | null;
    archivedAt?: number | null;
    createdAt?: number;
    updatedAt?: number;
    deviceId?: string | null;
  };
  version: {
    id: string;
    typeId: string;
    parentId?: string | null;
    definition: NoteTypeDefinition;
    createdAt?: number;
    deviceId?: string | null;
  };
}

export interface NoteTypeUpsertResult {
  typeId: string;
  versionId: string;
  currentVersionId: string | null;
  versionCreated: boolean;
  pointerUpdated: boolean;
}

/** Deterministic JSON for immutable-content comparisons. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function maxVersionId(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  return left >= right ? left : right;
}

function assertBuiltinUnchanged(
  input: NoteTypeUpsertInput,
  storedDefinition: NoteTypeDefinition
): void {
  const builtin = builtinNoteType(input.noteType.id);
  if (!builtin) return;

  const sameName = input.noteType.name === builtin.name;
  const sameVersion = input.version.id === builtin.versionId;
  const sameDefinition = stableJson(storedDefinition) === stableJson(builtin.definition);

  if (!sameName || !sameVersion || !sameDefinition) {
    throw new DomainError('forbidden', 'built-in note types are read-only', {
      reason: 'builtin_readonly',
      typeId: builtin.id
    });
  }
}

/**
 * Stores a version and updates the current pointer. Idempotent for a repeated
 * push of the same version content.
 */
export function upsert(ctx: ServiceContext, input: NoteTypeUpsertInput): NoteTypeUpsertResult {
  if (!input?.noteType || !input.version) {
    throw new DomainError('invalid_input', 'note_type and note_type_version are required', {
      reason: 'missing_payload'
    });
  }
  if (
    !input.version.definition ||
    !Array.isArray(input.version.definition.fields) ||
    !Array.isArray(input.version.definition.templates)
  ) {
    throw new DomainError('invalid_input', 'note type definition is malformed', {
      reason: 'invalid_definition'
    });
  }

  const typeId = (input.noteType.id ?? '').trim();
  const versionId = (input.version.id ?? '').trim();
  const name = (input.noteType.name ?? '').trim();

  if (typeId.length === 0) {
    throw new DomainError('invalid_input', 'note_type id is required', {
      reason: 'missing_type_id'
    });
  }
  if (versionId.length === 0) {
    throw new DomainError('invalid_input', 'note_type_version id is required', {
      reason: 'missing_version_id'
    });
  }
  if (input.version.typeId !== typeId) {
    throw new DomainError('invalid_input', 'version.type_id must match note_type.id', {
      reason: 'type_mismatch',
      typeId,
      versionTypeId: input.version.typeId
    });
  }
  if (name.length === 0) {
    throw new DomainError('invalid_input', 'note_type name is required', {
      reason: 'missing_type_name'
    });
  }

  const storedDefinition = toStoredNoteTypeDefinition(input.version.definition);
  const validation = validateNoteTypeDefinition(storedDefinition);
  if (validation.errors.length > 0) {
    throw new DomainError('invalid_input', 'invalid note type definition', {
      reason: 'invalid_definition',
      errors: validation.errors
    });
  }

  assertBuiltinUnchanged(input, storedDefinition);

  return ctx.db.transaction((tx) => {
    const existingType = tx.select().from(noteType).where(eq(noteType.id, typeId)).get();
    const existingVersion = tx
      .select()
      .from(noteTypeVersion)
      .where(and(eq(noteTypeVersion.typeId, typeId), eq(noteTypeVersion.id, versionId)))
      .get();

    if (existingVersion) {
      const sameContent =
        existingVersion.typeId === typeId &&
        (existingVersion.parentId ?? null) === (input.version.parentId ?? null) &&
        stableJson(existingVersion.definition) === stableJson(storedDefinition);
      if (!sameContent) {
        throw new DomainError(
          'conflict',
          `note type version "${versionId}" already exists with different content`,
          {
            reason: 'version_conflict',
            typeId,
            versionId,
            serverVersionId: existingVersion.id
          }
        );
      }
    }

    if (!existingType) {
      const requestedPointer = input.noteType.currentVersionId ?? versionId;
      if (requestedPointer !== versionId) {
        throw new DomainError('invalid_input', 'a new note type must point at its own version', {
          reason: 'invalid_initial_pointer',
          typeId,
          currentVersionId: requestedPointer,
          versionId
        });
      }

      tx.insert(noteType)
        .values({
          id: typeId,
          createdAt: input.noteType.createdAt ?? ctx.now,
          updatedAt: input.noteType.updatedAt ?? ctx.now,
          deletedAt: null,
          deviceId: input.noteType.deviceId ?? ctx.deviceId ?? null,
          serverSeq: nextServerSeq(tx),
          name,
          currentVersionId: versionId,
          archivedAt: input.noteType.archivedAt ?? null
        })
        .run();
    }

    let versionCreated = false;
    if (!existingVersion) {
      tx.insert(noteTypeVersion)
        .values({
          id: versionId,
          typeId,
          parentId: input.version.parentId ?? null,
          definition: storedDefinition,
          createdAt: input.version.createdAt ?? ctx.now,
          deviceId: input.version.deviceId ?? ctx.deviceId ?? null,
          serverSeq: nextServerSeq(tx)
        })
        .run();
      versionCreated = true;
    }

    let pointerUpdated = false;
    let currentVersionId = versionId;

    if (existingType) {
      const incomingUpdatedAt = input.noteType.updatedAt ?? ctx.now;
      const incomingDeviceId = input.noteType.deviceId ?? ctx.deviceId ?? null;
      const incomingPointer = input.noteType.currentVersionId ?? versionId;

      if (incomingUpdatedAt > existingType.updatedAt) {
        pointerUpdated = existingType.currentVersionId !== incomingPointer;
        tx.update(noteType)
          .set({
            name,
            archivedAt: input.noteType.archivedAt ?? existingType.archivedAt,
            currentVersionId: incomingPointer,
            updatedAt: incomingUpdatedAt,
            deviceId: incomingDeviceId,
            serverSeq: nextServerSeq(tx)
          })
          .where(eq(noteType.id, typeId))
          .run();
        currentVersionId = incomingPointer;
      } else if (incomingUpdatedAt === existingType.updatedAt) {
        const pointer = maxVersionId(existingType.currentVersionId, incomingPointer);
        if (pointer !== null && pointer !== existingType.currentVersionId) {
          tx.update(noteType)
            .set({
              currentVersionId: pointer,
              deviceId: incomingDeviceId,
              serverSeq: nextServerSeq(tx)
            })
            .where(eq(noteType.id, typeId))
            .run();
          pointerUpdated = true;
          currentVersionId = pointer;
        } else {
          currentVersionId = existingType.currentVersionId ?? pointer ?? versionId;
        }
      } else {
        currentVersionId = existingType.currentVersionId ?? versionId;
      }
    }

    return {
      typeId,
      versionId,
      currentVersionId,
      versionCreated,
      pointerUpdated
    };
  });
}

/** Reads the current pointer (used by MCP list/get and tests). */
export function currentVersionId(db: DbExecutor, typeId: string): string | null {
  const row = db
    .select({ currentVersionId: noteType.currentVersionId })
    .from(noteType)
    .where(eq(noteType.id, typeId))
    .get();
  return row?.currentVersionId ?? null;
}

export interface NoteTypeSummary {
  id: string;
  name: string;
  current_version_id: string | null;
  archived_at: number | null;
}

export interface NoteTypeListResult {
  note_types: NoteTypeSummary[];
  next_cursor: string | null;
}

export function list(
  ctx: ServiceContext,
  query: { limit: number; cursor?: string }
): NoteTypeListResult {
  const conditions = [isNull(noteType.deletedAt), isNull(noteType.archivedAt)];
  if (query.cursor !== undefined) conditions.push(gt(noteType.id, query.cursor));
  const rows = ctx.db
    .select()
    .from(noteType)
    .where(and(...conditions))
    .orderBy(noteType.id)
    .limit(query.limit + 1)
    .all();
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const noteTypes = page.map((row) => ({
    id: row.id,
    name: row.name,
    current_version_id: row.currentVersionId,
    archived_at: row.archivedAt
  }));
  return {
    note_types: noteTypes,
    next_cursor: hasMore && noteTypes.length > 0 ? noteTypes[noteTypes.length - 1].id : null
  };
}

export interface NoteTypeDetail {
  id: string;
  name: string;
  current_version_id: string | null;
  version_id: string;
  definition: NoteTypeDefinition;
}

export function get(ctx: ServiceContext, id: string, versionId?: string): NoteTypeDetail {
  const typeRow = ctx.db.select().from(noteType).where(eq(noteType.id, id)).get();
  if (!typeRow || typeRow.deletedAt !== null) {
    throw new DomainError('not_found', `note type "${id}" does not exist`);
  }
  const selectedVersionId = versionId ?? typeRow.currentVersionId;
  if (!selectedVersionId) {
    throw new DomainError('not_found', `note type "${id}" has no current version`);
  }
  const versionRow = ctx.db
    .select()
    .from(noteTypeVersion)
    .where(and(eq(noteTypeVersion.typeId, id), eq(noteTypeVersion.id, selectedVersionId)))
    .get();
  if (!versionRow) {
    throw new DomainError('not_found', `note type version "${selectedVersionId}" does not exist`);
  }
  return {
    id: typeRow.id,
    name: typeRow.name,
    current_version_id: typeRow.currentVersionId,
    version_id: versionRow.id,
    definition: versionRow.definition
  };
}
