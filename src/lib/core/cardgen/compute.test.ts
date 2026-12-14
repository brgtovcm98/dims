import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { cardId, customCardId } from '../ids/uuidv5.js';
import { builtinNoteType } from '../notetype/builtins.js';
import { toStoredNoteTypeDefinition } from '../notetype/validate.js';
import { computeCards, extractSortText, type CardGenNote } from './compute.js';
import { diffCards } from './diff.js';

const NOTE_ID = '0190f2c8-7a3b-7c4d-8e9f-0123456789ab';

function builtinVersion(id: 'basic' | 'reversed' | 'cloze' | 'type') {
  const type = builtinNoteType(id);
  if (type === undefined) {
    throw new Error(`missing built-in ${id}`);
  }
  return { id: type.versionId, typeId: type.id, definition: type.definition };
}

function note(notetype: CardGenNote['notetype'], fields: Record<string, string>): CardGenNote {
  return { id: NOTE_ID, notetype, fields };
}

const HASH = 'c'.repeat(64);

const japanese: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'reading', name: '읽는 법', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
    { id: 'example', name: '예문', kind: 'markdown', required: false },
    { id: 'translation', name: '예문 해석', kind: 'markdown', required: false },
    { id: 'pos', name: '품사', kind: 'markdown', required: false },
    { id: 'image', name: '이미지', kind: 'image', required: false },
    { id: 'audio', name: '발음', kind: 'audio', required: false },
    { id: 'memo', name: '메모', kind: 'markdown', required: false }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't-word-meaning',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [
        { field_id: 'word', style: 'title' },
        { field_id: 'example', style: 'body' }
      ],
      back: [
        { field_id: 'reading', style: 'body' },
        { field_id: 'meaning', style: 'body' },
        { field_id: 'translation', style: 'body' },
        { field_id: 'pos', style: 'secondary' },
        { field_id: 'image', style: 'body' },
        { field_id: 'audio', style: 'body' },
        { field_id: 'memo', style: 'secondary' }
      ]
    },
    {
      id: 't-meaning-word',
      name: '뜻 → 단어',
      mode: 'blocks',
      front: [{ field_id: 'meaning', style: 'body' }],
      back: [
        { field_id: 'word', style: 'title' },
        { field_id: 'reading', style: 'body' }
      ]
    },
    {
      id: 't-word-reading',
      name: '단어 → 읽기',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'body' }],
      back: [
        { field_id: 'reading', style: 'body' },
        { field_id: 'audio', style: 'body' }
      ]
    },
    {
      id: 't-example-translation',
      name: '예문 → 해석',
      mode: 'blocks',
      front: [{ field_id: 'example', style: 'body' }],
      back: [{ field_id: 'translation', style: 'body' }]
    }
  ],
  css: ''
};

const japaneseVersion = {
  id: 'type@7',
  typeId: '0190f2c8-0000-7000-8000-000000000001',
  definition: japanese
};

describe('computeCards — built-in types', () => {
  it('basic creates one card when front has content', async () => {
    const cards = await computeCards(
      note('basic', { front: 'hello', back: 'world' }),
      builtinVersion('basic')
    );
    expect(cards).toEqual([{ id: await cardId(NOTE_ID, 0), templateId: null, cardOrd: 0 }]);
  });

  it('basic ignores a front made of whitespace or formatting only', async () => {
    for (const front of ['   ', '**', '---', '<br>']) {
      await expect(
        computeCards(note('basic', { front }), builtinVersion('basic'))
      ).resolves.toEqual([]);
    }
  });

  it('reversed creates both directions, or only the filled direction', async () => {
    await expect(
      computeCards(note('reversed', { front: 'a', back: 'b' }), builtinVersion('reversed'))
    ).resolves.toEqual([
      { id: await cardId(NOTE_ID, 0), templateId: null, cardOrd: 0 },
      { id: await cardId(NOTE_ID, 1), templateId: null, cardOrd: 1 }
    ]);

    await expect(
      computeCards(note('reversed', { front: 'a', back: ' ' }), builtinVersion('reversed'))
    ).resolves.toEqual([{ id: await cardId(NOTE_ID, 0), templateId: null, cardOrd: 0 }]);

    await expect(
      computeCards(note('reversed', { front: '', back: 'b' }), builtinVersion('reversed'))
    ).resolves.toEqual([{ id: await cardId(NOTE_ID, 1), templateId: null, cardOrd: 1 }]);
  });

  it('cloze creates one card per distinct cloze number', async () => {
    const text = '{{c2::second}} {{c1::first}} {{c1::first again}}';
    await expect(computeCards(note('cloze', { text }), builtinVersion('cloze'))).resolves.toEqual([
      { id: await cardId(NOTE_ID, 1), templateId: null, cardOrd: 1 },
      { id: await cardId(NOTE_ID, 2), templateId: null, cardOrd: 2 }
    ]);
  });

  it('type requires both front and answer', async () => {
    await expect(
      computeCards(note('type', { front: 'q', answer: 'a' }), builtinVersion('type'))
    ).resolves.toEqual([{ id: await cardId(NOTE_ID, 0), templateId: null, cardOrd: 0 }]);

    await expect(
      computeCards(note('type', { front: 'q', answer: '  ' }), builtinVersion('type'))
    ).resolves.toEqual([]);
  });
});

describe('computeCards — custom types', () => {
  it('creates one card per fully filled template', async () => {
    const cards = await computeCards(
      note('custom', {
        word: '見直す',
        reading: 'みなおす',
        meaning: '다시 보다',
        example: '計画を見直す。',
        translation: ''
      }),
      japaneseVersion
    );

    expect(cards.map((card) => card.templateId)).toEqual([
      't-word-meaning',
      't-meaning-word',
      't-word-reading'
    ]);
    expect(cards.map((card) => card.cardOrd)).toEqual([0, 1, 2]);
    expect(cards[0].id).toBe(await customCardId(NOTE_ID, 't-word-meaning'));
  });

  it('creates four cards when the optional translation is present', async () => {
    const cards = await computeCards(
      note('custom', {
        word: '見直す',
        reading: 'みなおす',
        meaning: '다시 보다',
        example: '計画を見直す。',
        translation: '계획을 다시 보다.'
      }),
      japaneseVersion
    );
    expect(cards).toHaveLength(4);
    expect(cards[3].templateId).toBe('t-example-translation');
    expect(cards[3].cardOrd).toBe(3);
  });

  it('creates no cards when a required field is missing', async () => {
    await expect(
      computeCards(
        note('custom', {
          word: '見直す',
          reading: '   ',
          meaning: '다시 보다',
          example: '計画を見直す。'
        }),
        japaneseVersion
      )
    ).resolves.toEqual([]);
  });

  it('skips a template whose optional block on one face is empty', async () => {
    const definition: NoteTypeDefinition = {
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: 'Optional back',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f2', style: 'body' }]
        }
      ],
      css: ''
    };
    const version = { id: 'v1', typeId: 'custom', definition };

    await expect(computeCards(note('custom', { f1: 'front', f2: '' }), version)).resolves.toEqual(
      []
    );
  });

  it('treats an HTML back face that references the front as filled', async () => {
    const definition: NoteTypeDefinition = {
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 'h1',
          name: 'Front only',
          mode: 'html',
          front_html: '{{f:f1}}',
          back_html: '{{@앞면}}'
        },
        {
          id: 'h2',
          name: 'Back condition',
          mode: 'html',
          front_html: '{{f:f1}}',
          back_html: '{{#f:f2}}{{f:f2}}{{/f:f2}}'
        }
      ],
      css: ''
    };
    const version = { id: 'v1', typeId: 'custom', definition };

    const cards = await computeCards(note('custom', { f1: 'front', f2: '' }), version);
    expect(cards.map((card) => card.templateId)).toEqual(['h1']);
  });

  it('counts a media reference as a filled HTML face field', async () => {
    const definition: NoteTypeDefinition = {
      fields: [
        { id: 'front', name: 'Front', kind: 'markdown', required: true },
        { id: 'image', name: 'Image', kind: 'image', required: false }
      ],
      sort_field_id: 'front',
      templates: [
        {
          id: 'h1',
          name: 'Image back',
          mode: 'html',
          front_html: '{{f:front}}',
          back_html: '{{f:image}}'
        }
      ],
      css: ''
    };
    const version = { id: 'v1', typeId: 'custom', definition };

    const cards = await computeCards(
      note('custom', { front: 'front', image: `![](/media/${HASH})` }),
      version
    );
    expect(cards).toHaveLength(1);
  });

  it('keeps the same cards after a display-name rename when the template is stored by id', async () => {
    const stored = toStoredNoteTypeDefinition({
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 'h1',
          name: 'HTML',
          mode: 'html',
          front_html: '{{Front}}',
          back_html: '{{Back}}'
        }
      ],
      css: ''
    });
    const renamed: NoteTypeDefinition = {
      ...stored,
      fields: [
        { id: 'f1', name: 'Renamed', kind: 'markdown', required: true },
        { id: 'f2', name: 'Also renamed', kind: 'markdown', required: false }
      ]
    };

    const before = await computeCards(note('custom', { f1: 'front', f2: 'back' }), {
      id: 'v1',
      typeId: 'custom',
      definition: stored
    });
    const after = await computeCards(note('custom', { f1: 'front', f2: 'back' }), {
      id: 'v2',
      typeId: 'custom',
      definition: renamed
    });

    expect(after).toEqual(before);
  });
});

describe('extractSortText', () => {
  it('uses the front field for basic/reversed/type and text for cloze', () => {
    expect(
      extractSortText(note('basic', { front: '**Hello** _world_' }), builtinVersion('basic'))
    ).toBe('Hello world');
    expect(
      extractSortText(note('cloze', { text: 'A {{c1::word::noun}} B' }), builtinVersion('cloze'))
    ).toBe('A word B');
  });

  it('uses sort_field_id for custom types', () => {
    expect(
      extractSortText(
        note('custom', { word: '見直す', reading: 'みなおす', meaning: '다시 보다' }),
        japaneseVersion
      )
    ).toBe('見直す');
  });
});

describe('diffCards', () => {
  it('splits computed ids into create, revive, keep and soft delete', async () => {
    const keep = await cardId(NOTE_ID, 0);
    const revive = await cardId(NOTE_ID, 1);
    const stale = await cardId(NOTE_ID, 2);
    const create = await cardId(NOTE_ID, 3);

    const computed = [
      { id: keep, templateId: null, cardOrd: 0 },
      { id: revive, templateId: null, cardOrd: 1 },
      { id: create, templateId: null, cardOrd: 3 }
    ];
    const diff = diffCards(
      [
        { id: keep, deletedAt: null },
        { id: revive, deletedAt: 123 },
        { id: stale, deletedAt: null }
      ],
      computed
    );

    expect(diff).toEqual({
      create: [create],
      revive: [revive],
      softDelete: [stale],
      keep: [keep]
    });
  });
});
