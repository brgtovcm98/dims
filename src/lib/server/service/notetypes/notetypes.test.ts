import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../../shared/types.js';
import { builtinNoteType } from '../../../core/notetype/builtins.js';
import { noteType, noteTypeVersion } from '../../db/schema.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import type { ServiceContext } from '../context.js';
import { currentVersionId, upsert, type NoteTypeUpsertInput } from './index.js';

const NOW = 1_700_000_100_000;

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
let ctx: ServiceContext;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  ctx = { db: current.db, now: NOW, actor: 'sync', deviceId: 'device-a' };
});

afterEach(() => {
  current.cleanup();
});

function input(overrides: Partial<NoteTypeUpsertInput> = {}): NoteTypeUpsertInput {
  return {
    noteType: {
      id: 'type-1',
      name: 'Custom',
      currentVersionId: 'type-1@v1',
      createdAt: NOW,
      updatedAt: NOW
    },
    version: {
      id: 'type-1@v1',
      typeId: 'type-1',
      definition,
      createdAt: NOW
    },
    ...overrides
  };
}

describe('notetypes.upsert', () => {
  it('stores a note type and its immutable version in one transaction', () => {
    const result = upsert(ctx, input());

    expect(result).toMatchObject({
      typeId: 'type-1',
      versionId: 'type-1@v1',
      currentVersionId: 'type-1@v1',
      versionCreated: true,
      pointerUpdated: false
    });

    const row = current.db.select().from(noteType).where(eq(noteType.id, 'type-1')).get();
    expect(row?.currentVersionId).toBe('type-1@v1');
    const version = current.db
      .select()
      .from(noteTypeVersion)
      .where(eq(noteTypeVersion.id, 'type-1@v1'))
      .get();
    expect(version?.definition).toEqual(definition);
  });

  it('is idempotent for the same version content', () => {
    upsert(ctx, input());
    const again = upsert(ctx, input({ noteType: { ...input().noteType, updatedAt: NOW } }));
    expect(again.versionCreated).toBe(false);
    expect(current.db.select().from(noteTypeVersion).all()).toHaveLength(5);
  });

  it('rejects the same version id with different content', () => {
    upsert(ctx, input());
    const changed = input({
      version: {
        ...input().version,
        definition: {
          ...definition,
          fields: [definition.fields[0], { ...definition.fields[1], name: 'Renamed back' }]
        }
      }
    });
    expect(() => upsert(ctx, changed)).toThrowError(
      expect.objectContaining({
        code: 'conflict',
        details: expect.objectContaining({ reason: 'version_conflict' })
      })
    );
  });

  it('rejects invalid definitions and type mismatches', () => {
    expect(() =>
      upsert(
        ctx,
        input({
          version: {
            ...input().version,
            definition: { ...definition, sort_field_id: 'missing' }
          }
        })
      )
    ).toThrowError(expect.objectContaining({ code: 'invalid_input' }));

    expect(() =>
      upsert(ctx, input({ version: { ...input().version, typeId: 'other' } }))
    ).toThrowError(expect.objectContaining({ code: 'invalid_input' }));
  });

  it('keeps built-in types read-only', () => {
    const basic = builtinNoteType('basic');
    if (!basic) throw new Error('missing basic');

    const identical = upsert(ctx, {
      noteType: {
        id: 'basic',
        name: basic.name,
        currentVersionId: basic.versionId,
        createdAt: NOW,
        updatedAt: NOW
      },
      version: {
        id: basic.versionId,
        typeId: 'basic',
        definition: basic.definition,
        createdAt: NOW
      }
    });
    expect(identical.versionCreated).toBe(false);

    expect(() =>
      upsert(ctx, {
        noteType: {
          id: 'basic',
          name: 'Changed',
          currentVersionId: basic.versionId,
          createdAt: NOW,
          updatedAt: NOW
        },
        version: {
          id: basic.versionId,
          typeId: 'basic',
          definition: basic.definition,
          createdAt: NOW
        }
      })
    ).toThrowError(expect.objectContaining({ code: 'forbidden' }));
  });

  it('updates the current pointer with LWW and breaks ties by version id', () => {
    upsert(ctx, input());

    const v2 = input({
      noteType: { ...input().noteType, currentVersionId: 'type-1@v2', updatedAt: NOW + 10 },
      version: { ...input().version, id: 'type-1@v2', definition }
    });
    expect(upsert(ctx, v2).currentVersionId).toBe('type-1@v2');

    const olderV1 = input({
      noteType: { ...input().noteType, currentVersionId: 'type-1@v1', updatedAt: NOW + 5 }
    });
    expect(upsert(ctx, olderV1).currentVersionId).toBe('type-1@v2');

    upsert(
      ctx,
      input({
        noteType: {
          ...input().noteType,
          id: 'type-2',
          currentVersionId: 'type-2@a',
          updatedAt: NOW
        },
        version: { ...input().version, id: 'type-2@a', typeId: 'type-2' }
      })
    );
    const tie = input({
      noteType: { ...input().noteType, id: 'type-2', currentVersionId: 'type-2@b', updatedAt: NOW },
      version: { ...input().version, id: 'type-2@b', typeId: 'type-2' }
    });
    expect(upsert(ctx, tie).currentVersionId).toBe('type-2@b');
    expect(currentVersionId(current.db, 'type-2')).toBe('type-2@b');
  });
});
