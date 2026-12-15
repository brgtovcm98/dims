import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import { createTestDb, createTestStore, seedBuiltinData } from '../__fixtures__/testing.js';
import type { DimsDB } from '../db/dexie.js';
import type { ClientStore } from './context.js';
import { saveNoteLocally } from './actions/note.js';
import { reviewCardLocally } from './actions/review.js';
import {
  saveNoteTypeLocally,
  updateNoteTypeMetadataLocally,
  upsertDeckLocally
} from './actions/entities.js';
import { applyNoteVersionLocally, planNoteVersionLocally } from './actions/version.js';
import { customCardId } from '../../core/ids/uuidv5.js';
import { notePayloadSchema, noteTypePayloadSchema } from '../../shared/schema/sync.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

const NOW = 1_700_000_000_000;

const field = (id: string, name: string, required = false) => ({
  id,
  name,
  kind: 'markdown' as const,
  required
});

const blocks = (id: string, name: string, front: string, back: string) => ({
  id,
  name,
  mode: 'blocks' as const,
  front: [{ field_id: front, style: 'body' as const }],
  back: [{ field_id: back, style: 'body' as const }]
});

const v1: NoteTypeDefinition = {
  fields: [field('f1', '단어', true), field('f2', '뜻'), field('f3', '옛 필드')],
  sort_field_id: 'f1',
  templates: [blocks('t1', '단어 → 뜻', 'f1', 'f2'), blocks('t2', '단어 → 옛 필드', 'f1', 'f3')],
  css: ''
};

const v2: NoteTypeDefinition = {
  fields: [field('f1', '표제어', true), field('f2', '의미'), field('f4', '예문')],
  sort_field_id: 'f1',
  templates: [blocks('t1', '단어 → 뜻', 'f1', 'f2'), blocks('t3', '뜻 → 단어', 'f2', 'f1')],
  css: ''
};

let db: DimsDB;
let store: ClientStore;

beforeEach(async () => {
  db = await createTestDb();
  await seedBuiltinData(db, NOW);
  store = createTestStore(db, () => NOW + 10);
});

afterEach(async () => {
  await db.delete();
});

async function seedCustomNote() {
  await saveNoteTypeLocally(store, {
    typeId: 'custom',
    name: '단어',
    definition: v1,
    versionId: 'v1',
    parentId: null,
    now: NOW
  });
  await saveNoteLocally(store, {
    id: 'note-1',
    deckId: 'deck-1',
    notetype: 'custom',
    versionId: 'v1',
    fields: { f1: 'apple', f2: '사과', f3: 'legacy' },
    tags: ['english'],
    now: NOW + 1
  });
}

describe('D11 apply note version', () => {
  it('migrates values by field id and keeps card id, schedule and review history', async () => {
    await seedCustomNote();
    const t1Id = await customCardId('note-1', 't1');
    const t2Id = await customCardId('note-1', 't2');
    expect(
      (await db.card.where('note_id').equals('note-1').toArray()).map((c) => c.id).sort()
    ).toEqual([t1Id, t2Id].sort());

    await reviewCardLocally(store, {
      cardId: t1Id,
      rating: Rating.Good,
      durationMs: 900,
      now: NOW + 100
    });
    const reviewed = (await db.card.get(t1Id))!;
    expect(reviewed.state).not.toBe(0);
    const logCount = await db.review_log.where('card_id').equals(t1Id).count();
    expect(logCount).toBe(1);

    await saveNoteTypeLocally(store, {
      typeId: 'custom',
      name: '단어',
      definition: v2,
      versionId: 'v2',
      parentId: 'v1',
      now: NOW + 200
    });

    const plan = await planNoteVersionLocally(store, {
      noteId: 'note-1',
      toVersionId: 'v2'
    });
    expect(plan.plan.droppedFields).toEqual([{ fieldId: 'f3', name: '옛 필드', value: 'legacy' }]);
    expect(plan.plan.missingRequired).toEqual([]);
    expect(plan.plan.cards.keep).toEqual([t1Id]);
    expect(plan.plan.cards.drop).toEqual([t2Id]);

    const outboxBefore = await db.outbox.count();
    const result = await applyNoteVersionLocally(store, {
      noteId: 'note-1',
      toVersionId: 'v2',
      now: NOW + 300
    });

    expect(result.note.version_id).toBe('v2');
    expect(result.note.fields).toEqual({ f1: 'apple', f2: '사과', f4: '' });
    expect(result.note.sort_text).toBe('apple');

    const kept = (await db.card.get(t1Id))!;
    expect(kept.deleted_at).toBeNull();
    expect(kept.template_id).toBe('t1');
    expect(kept.state).toBe(reviewed.state);
    expect(kept.reps).toBe(reviewed.reps);
    expect(kept.stability).toBe(reviewed.stability);
    expect(await db.review_log.where('card_id').equals(t1Id).count()).toBe(1);

    const dropped = (await db.card.get(t2Id))!;
    expect(dropped.deleted_at).not.toBeNull();

    const t3Id = await customCardId('note-1', 't3');
    const created = (await db.card.get(t3Id))!;
    expect(created).toMatchObject({
      note_id: 'note-1',
      template_id: 't3',
      state: 0,
      deleted_at: null
    });

    const ops = await db.outbox.orderBy('device_seq').toArray();
    expect(ops.length).toBe(outboxBefore + 1);
    const noteOp = ops.at(-1)!;
    expect(noteOp).toMatchObject({ kind: 'upsert', entity: 'note', entity_id: 'note-1' });
    expect(noteOp.payload).toMatchObject({
      id: 'note-1',
      version_id: 'v2',
      original_version_id: 'v1',
      fields: { f1: 'apple', f2: '사과', f4: '' }
    });
    expect(notePayloadSchema.safeParse(noteOp.payload).success).toBe(true);
  });

  it('saves editor tag and deck changes in the same D11 transaction and outbox', async () => {
    await seedCustomNote();
    await upsertDeckLocally(store, {
      id: 'deck-2',
      groupName: 'Group',
      name: 'Deck 2',
      now: NOW + 50
    });
    await saveNoteTypeLocally(store, {
      typeId: 'custom',
      name: '단어',
      definition: v2,
      versionId: 'v2',
      parentId: 'v1',
      now: NOW + 200
    });
    const outboxBefore = await db.outbox.count();

    const result = await applyNoteVersionLocally(store, {
      noteId: 'note-1',
      toVersionId: 'v2',
      deckId: 'deck-2',
      tags: ['foo', 'bar'],
      now: NOW + 300
    });

    expect(result.note.deck_id).toBe('deck-2');
    const cards = await db.card.where('note_id').equals('note-1').toArray();
    expect(
      cards.filter((card) => card.deleted_at === null).every((card) => card.deck_id === 'deck-2')
    ).toBe(true);
    const tags = await db.note_tag.where('note_id').equals('note-1').toArray();
    expect(
      tags
        .filter((row) => row.deleted_at === null)
        .map((row) => row.tag)
        .sort()
    ).toEqual(['bar', 'foo']);
    expect(tags.find((row) => row.tag === 'english')?.deleted_at).not.toBeNull();

    const addedOps = (await db.outbox.orderBy('device_seq').toArray()).slice(outboxBefore);
    expect(addedOps.map((op) => `${op.kind}:${op.entity}:${op.entity_id}`)).toEqual([
      'upsert:note_tag:note-1:bar',
      'upsert:note_tag:note-1:foo',
      'delete:note_tag:note-1:english',
      'upsert:note:note-1'
    ]);
    expect(addedOps.at(-1)?.payload).toMatchObject({
      id: 'note-1',
      deck_id: 'deck-2',
      version_id: 'v2',
      original_version_id: 'v1'
    });
  });

  it('blocks missing required values and lets editor-provided values satisfy them', async () => {
    await seedCustomNote();
    const v3: NoteTypeDefinition = {
      fields: [field('f1', '단어', true), field('f2', '뜻'), field('f5', '발음', true)],
      sort_field_id: 'f1',
      templates: [blocks('t1', '단어 → 뜻', 'f1', 'f2'), blocks('t4', '단어 → 발음', 'f1', 'f5')],
      css: ''
    };
    await saveNoteTypeLocally(store, {
      typeId: 'custom',
      name: '단어',
      definition: v3,
      versionId: 'v3',
      parentId: 'v2',
      now: NOW + 400
    });

    const before = await db.note.get('note-1');
    const plan = await planNoteVersionLocally(store, { noteId: 'note-1', toVersionId: 'v3' });
    expect(plan.plan.missingRequired).toEqual(['f5']);

    await expect(
      applyNoteVersionLocally(store, { noteId: 'note-1', toVersionId: 'v3', now: NOW + 500 })
    ).rejects.toThrow(/missing required fields/);
    expect((await db.note.get('note-1'))?.version_id).toBe(before?.version_id);
    expect((await db.outbox.toArray()).filter((op) => op.entity === 'note')).toHaveLength(1);

    const applied = await applyNoteVersionLocally(store, {
      noteId: 'note-1',
      toVersionId: 'v3',
      fields: { f5: '애플' },
      now: NOW + 600
    });
    expect(applied.note.version_id).toBe('v3');
    expect(applied.note.fields.f5).toBe('애플');
    const addedCard = await customCardId('note-1', 't4');
    expect((await db.card.get(addedCard))?.deleted_at).toBeNull();
  });
});

describe('note type metadata actions', () => {
  it('renames and archives without creating a version, repeating the current version in the op', async () => {
    await seedCustomNote();
    const versionCount = await db.note_type_version.count();

    const renamed = await updateNoteTypeMetadataLocally(store, {
      typeId: 'custom',
      name: '  새 이름  ',
      now: NOW + 700
    });
    expect(renamed.name).toBe('새 이름');
    expect(await db.note_type_version.count()).toBe(versionCount);
    const renameOp = (await db.outbox.orderBy('device_seq').last())!;
    expect(renameOp.entity).toBe('note_type');
    expect(renameOp.payload).toMatchObject({
      id: 'custom',
      name: '새 이름'
    });
    expect(renameOp.payload).not.toHaveProperty('current_version_id');
    expect((renameOp.payload as { version?: { id?: string } }).version?.id).toBe('v1');
    expect(noteTypePayloadSchema.safeParse(renameOp.payload).success).toBe(true);

    const archived = await updateNoteTypeMetadataLocally(store, {
      typeId: 'custom',
      archivedAt: NOW + 800,
      now: NOW + 800
    });
    expect(archived.archived_at).toBe(NOW + 800);
  });

  it('rejects metadata writes for built-in types', async () => {
    await expect(
      updateNoteTypeMetadataLocally(store, { typeId: 'basic', name: '바뀜' })
    ).rejects.toThrow('built-in note types are read-only');
    await expect(
      saveNoteTypeLocally(store, {
        typeId: 'basic',
        name: '바뀜',
        definition: v1,
        versionId: 'basic@2'
      })
    ).rejects.toThrow('built-in note types are read-only');
  });
});
