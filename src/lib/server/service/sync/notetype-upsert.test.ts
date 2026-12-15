import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { builtinNoteType } from '../../../core/notetype/builtins.js';
import type { SyncOp, SyncOpResult } from '../../../shared/schema/sync.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import { noteType, noteTypeVersion } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { pushSync } from './push.js';
import { ctxFor, insertDevice, nextSeq, SYNC_NOW } from './testing.js';

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'f1', name: 'Front', kind: 'markdown', required: true },
    { id: 'f2', name: 'Back', kind: 'markdown', required: false }
  ],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: 'Front to back',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    }
  ],
  css: ''
};

let current: TestDatabase;

beforeEach(() => {
  current = createTestDatabase(SYNC_NOW - 100_000);
  insertDevice(current, { id: 'device-1' });
});

afterEach(() => {
  current.cleanup();
});

function typeOp(
  overrides: {
    id?: string;
    name?: string;
    versionId?: string;
    parentId?: string | null;
    currentVersionId?: string;
    definition?: NoteTypeDefinition;
    createdAt?: number;
    updatedAt?: number;
  } = {}
): SyncOp {
  const id = overrides.id ?? 'type-1';
  const versionId = overrides.versionId ?? `${id}@v1`;
  const createdAt = overrides.createdAt ?? SYNC_NOW;
  const updatedAt = overrides.updatedAt ?? createdAt;
  return {
    device_seq: nextSeq(),
    kind: 'upsert',
    entity: 'note_type',
    entity_id: id,
    client_time: updatedAt,
    payload: {
      id,
      name: overrides.name ?? 'Custom',
      current_version_id: overrides.currentVersionId ?? versionId,
      archived_at: null,
      created_at: createdAt,
      updated_at: updatedAt,
      deleted_at: null,
      device_id: 'device-1',
      version: {
        id: versionId,
        type_id: id,
        parent_id: overrides.parentId ?? null,
        definition: overrides.definition ?? definition,
        created_at: createdAt,
        device_id: 'device-1'
      }
    }
  };
}

async function pushType(op: SyncOp): Promise<SyncOpResult> {
  const response = await pushSync(ctxFor(current, 'device-1', SYNC_NOW), {
    protocol: SYNC_PROTOCOL,
    device_id: 'device-1',
    ack_seq: 0,
    ops: [op]
  });
  return response.results[0]!;
}

describe('sync note_type upsert (actual sync/entity-ops handler)', () => {
  it('stores a note type and its immutable version in one transaction', async () => {
    const result = await pushType(typeOp());
    expect(result.status).toBe('applied');

    const row = current.db.select().from(noteType).where(eq(noteType.id, 'type-1')).get();
    expect(row?.currentVersionId).toBe('type-1@v1');
    const version = current.db
      .select()
      .from(noteTypeVersion)
      .where(eq(noteTypeVersion.id, 'type-1@v1'))
      .get();
    expect(version?.definition).toEqual(definition);
  });

  it('is idempotent for the same version content', async () => {
    expect((await pushType(typeOp())).status).toBe('applied');
    const again = await pushType(typeOp({ updatedAt: SYNC_NOW }));
    expect(again.status).toBe('applied');
    expect(current.db.select().from(noteTypeVersion).all()).toHaveLength(5);
  });

  it('rejects the same version id with different content', async () => {
    expect((await pushType(typeOp())).status).toBe('applied');
    const changedDefinition: NoteTypeDefinition = {
      ...definition,
      fields: [definition.fields[0]!, { ...definition.fields[1]!, name: 'Renamed back' }]
    };
    const changed = await pushType(typeOp({ definition: changedDefinition }));
    expect(changed).toMatchObject({ status: 'rejected', reason: 'version_conflict' });
    expect(
      current.db.select().from(noteTypeVersion).where(eq(noteTypeVersion.id, 'type-1@v1')).get()
        ?.definition
    ).toEqual(definition);
  });

  it('rejects invalid definitions and type mismatches', async () => {
    const invalidDefinition = await pushType(
      typeOp({
        definition: { ...definition, sort_field_id: 'missing' }
      })
    );
    expect(invalidDefinition.status).toBe('rejected');
    expect(invalidDefinition.reason).toMatch(/^invalid_definition:/);
    expect(
      current.db.select().from(noteType).where(eq(noteType.id, 'type-1')).get()
    ).toBeUndefined();

    const badVersion = typeOp({ id: 'type-2', versionId: 'type-2@v1' });
    (badVersion.payload.version as Record<string, unknown>).type_id = 'other';
    const bad = await pushType(badVersion);
    expect(bad).toMatchObject({ status: 'rejected', reason: 'invalid_input' });
  });

  it('keeps built-in types read-only', async () => {
    const basic = builtinNoteType('basic');
    if (!basic) throw new Error('missing basic');
    const basicOp = (name = basic.name): SyncOp => ({
      device_seq: nextSeq(),
      kind: 'upsert',
      entity: 'note_type',
      entity_id: basic.id,
      client_time: SYNC_NOW,
      payload: {
        id: basic.id,
        name,
        current_version_id: basic.versionId,
        archived_at: null,
        created_at: SYNC_NOW,
        updated_at: SYNC_NOW,
        deleted_at: null,
        device_id: 'device-1',
        version: {
          id: basic.versionId,
          type_id: basic.id,
          parent_id: null,
          definition: basic.definition,
          created_at: SYNC_NOW,
          device_id: 'device-1'
        }
      }
    });

    expect((await pushType(basicOp())).status).toBe('applied');
    expect(current.db.select().from(noteTypeVersion).all()).toHaveLength(4);
    const changed = await pushType(basicOp('Changed'));
    expect(changed).toMatchObject({ status: 'rejected', reason: 'builtin_read_only' });
  });

  it('updates the current pointer with LWW and breaks ties by version id', async () => {
    expect((await pushType(typeOp())).status).toBe('applied');

    const v2 = await pushType(
      typeOp({
        versionId: 'type-1@v2',
        currentVersionId: 'type-1@v2',
        updatedAt: SYNC_NOW + 10
      })
    );
    expect(v2.status).toBe('applied');
    expect(
      current.db.select().from(noteType).where(eq(noteType.id, 'type-1')).get()?.currentVersionId
    ).toBe('type-1@v2');

    const olderV1 = await pushType(
      typeOp({
        versionId: 'type-1@v1',
        currentVersionId: 'type-1@v1',
        updatedAt: SYNC_NOW + 5
      })
    );
    expect(olderV1.status).toBe('applied');
    expect(
      current.db.select().from(noteType).where(eq(noteType.id, 'type-1')).get()?.currentVersionId
    ).toBe('type-1@v2');

    expect(
      (
        await pushType(
          typeOp({
            id: 'type-2',
            versionId: 'type-2@a',
            currentVersionId: 'type-2@a',
            updatedAt: SYNC_NOW
          })
        )
      ).status
    ).toBe('applied');
    const tie = await pushType(
      typeOp({
        id: 'type-2',
        versionId: 'type-2@b',
        currentVersionId: 'type-2@b',
        updatedAt: SYNC_NOW
      })
    );
    expect(tie.status).toBe('applied');
    expect(
      current.db.select().from(noteType).where(eq(noteType.id, 'type-2')).get()?.currentVersionId
    ).toBe('type-2@b');
  });
});
