/**
 * One-time initial rows (I 4절): server sync state (random epoch), the
 * singleton settings row, and the four built-in note types with their
 * immutable `<id>@1` definitions.
 */
import { eq } from 'drizzle-orm';
import type { NoteTypeDefinition } from '../../shared/types.js';
import type { OpenedDatabase } from './client.js';
import { noteType, noteTypeVersion, serverSyncState, settings } from './schema.js';
import { nextServerSeq, SERVER_SYNC_STATE_ID } from './seq.js';

interface BuiltinType {
  id: string;
  name: string;
  definition: NoteTypeDefinition;
}

const markdown = (id: string, name: string, required: boolean) => ({
  id,
  name,
  kind: 'markdown' as const,
  required
});

const BUILTIN_TYPES: BuiltinType[] = [
  {
    id: 'basic',
    name: '기본',
    definition: {
      fields: [
        markdown('front', '앞면', true),
        markdown('back', '뒷면', true),
        markdown('memo', '메모', false)
      ],
      sort_field_id: 'front',
      templates: [
        {
          id: 'default',
          name: '기본',
          mode: 'blocks',
          front: [{ field_id: 'front', style: 'body' }],
          back: [
            { field_id: 'back', style: 'body' },
            { field_id: 'memo', style: 'secondary' }
          ]
        }
      ],
      css: ''
    }
  },
  {
    id: 'reversed',
    name: '양방향',
    definition: {
      fields: [
        markdown('front', '앞면', true),
        markdown('back', '뒷면', true),
        markdown('memo', '메모', false)
      ],
      sort_field_id: 'front',
      templates: [
        {
          id: 'forward',
          name: '앞 → 뒤',
          mode: 'blocks',
          front: [{ field_id: 'front', style: 'body' }],
          back: [
            { field_id: 'back', style: 'body' },
            { field_id: 'memo', style: 'secondary' }
          ]
        },
        {
          id: 'reverse',
          name: '뒤 → 앞',
          mode: 'blocks',
          front: [{ field_id: 'back', style: 'body' }],
          back: [
            { field_id: 'front', style: 'body' },
            { field_id: 'memo', style: 'secondary' }
          ]
        }
      ],
      css: ''
    }
  },
  {
    id: 'cloze',
    name: '빈칸 채우기',
    definition: {
      fields: [markdown('text', '내용', true), markdown('memo', '메모', false)],
      sort_field_id: 'text',
      templates: [
        {
          id: 'default',
          name: '기본',
          mode: 'blocks',
          front: [{ field_id: 'text', style: 'body' }],
          back: [
            { field_id: 'text', style: 'body' },
            { field_id: 'memo', style: 'secondary' }
          ]
        }
      ],
      css: ''
    }
  },
  {
    id: 'type',
    name: '입력형',
    definition: {
      fields: [
        markdown('front', '앞면', true),
        markdown('answer', '정답', true),
        markdown('memo', '메모', false)
      ],
      sort_field_id: 'front',
      templates: [
        {
          id: 'default',
          name: '기본',
          mode: 'blocks',
          front: [{ field_id: 'front', style: 'body' }],
          back: [
            { field_id: 'answer', style: 'body' },
            { field_id: 'memo', style: 'secondary' }
          ]
        }
      ],
      css: ''
    }
  }
];

export function seedInitialData(opened: OpenedDatabase, now: number): boolean {
  const { db } = opened;

  return db.transaction((tx) => {
    const existing = tx
      .select({ id: serverSyncState.id })
      .from(serverSyncState)
      .where(eq(serverSyncState.id, SERVER_SYNC_STATE_ID))
      .get();

    if (existing) {
      return false;
    }

    tx.insert(serverSyncState)
      .values({
        id: SERVER_SYNC_STATE_ID,
        lastSeq: 0,
        purgedThroughSeq: 0,
        epoch: globalThis.crypto.randomUUID()
      })
      .run();

    tx.insert(settings)
      .values({
        id: 'singleton',
        createdAt: now,
        updatedAt: now,
        deviceId: null,
        serverSeq: nextServerSeq(tx)
      })
      .run();

    for (const builtin of BUILTIN_TYPES) {
      tx.insert(noteType)
        .values({
          id: builtin.id,
          createdAt: now,
          updatedAt: now,
          deviceId: null,
          serverSeq: nextServerSeq(tx),
          name: builtin.name,
          currentVersionId: null,
          archivedAt: null
        })
        .run();

      tx.insert(noteTypeVersion)
        .values({
          id: `${builtin.id}@1`,
          typeId: builtin.id,
          parentId: null,
          definition: builtin.definition,
          createdAt: now,
          deviceId: null,
          serverSeq: nextServerSeq(tx)
        })
        .run();

      tx.update(noteType)
        .set({ currentVersionId: `${builtin.id}@1` })
        .where(eq(noteType.id, builtin.id))
        .run();
    }

    return true;
  });
}

export { BUILTIN_TYPES };
