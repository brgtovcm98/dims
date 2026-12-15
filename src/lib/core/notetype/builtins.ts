/**
 * Built-in note types (D 1절, B 3절).
 *
 * The four built-in types are read-only and their ids/definitions are part of
 * the synced data model. `src/lib/server/db/seed.ts` installs the same values
 * as `<id>@1` versions; `src/lib/server/db/schema.test.ts` keeps the two in sync.
 *
 * This module is pure TypeScript: no Node, SvelteKit or DB imports.
 */
import type { NoteTypeDefinition } from '../../shared/types.js';

export type BuiltinNoteTypeId = 'basic' | 'reversed' | 'cloze' | 'type';

export interface BuiltinNoteType {
  id: BuiltinNoteTypeId;
  name: string;
  /** Immutable version id installed by the seed (`<id>@1`). */
  versionId: string;
  definition: NoteTypeDefinition;
}

function markdown(id: string, name: string, required: boolean) {
  return { id, name, kind: 'markdown' as const, required };
}

export const BUILTIN_NOTE_TYPE_IDS: readonly BuiltinNoteTypeId[] = [
  'basic',
  'reversed',
  'cloze',
  'type'
];

export const BUILTIN_NOTE_TYPES: readonly BuiltinNoteType[] = [
  {
    id: 'basic',
    name: '기본',
    versionId: 'basic@1',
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
    versionId: 'reversed@1',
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
    versionId: 'cloze@1',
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
    versionId: 'type@1',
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

export function isBuiltinNoteTypeId(id: string): id is BuiltinNoteTypeId {
  return (BUILTIN_NOTE_TYPE_IDS as readonly string[]).includes(id);
}

export function builtinNoteType(id: string): BuiltinNoteType | undefined {
  return BUILTIN_NOTE_TYPES.find((type) => type.id === id);
}

export type {
  BlockStyle,
  FieldKind,
  NoteTypeBlock,
  NoteTypeDefinition,
  NoteTypeField,
  NoteTypeTemplate,
  NoteTypeTemplateBlocks,
  NoteTypeTemplateHtml,
  TemplateMode
} from '../../shared/types.js';
