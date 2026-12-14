/** Local fixtures for the M1 render golden tests (docs/D 6절). */
import type { RenderInput, RenderNoteTypeDefinition } from '../types.js';

export const IMAGE_SHA = 'a'.repeat(64);
export const AUDIO_SHA = 'b'.repeat(64);

export const japaneseDefinition: RenderNoteTypeDefinition = {
  fields: [
    { id: 'f-word', name: '단어', kind: 'markdown' },
    { id: 'f-reading', name: '읽기', kind: 'markdown' },
    { id: 'f-meaning', name: '뜻', kind: 'markdown' },
    { id: 'f-example', name: '예문', kind: 'markdown' },
    { id: 'f-example-meaning', name: '예문 해석', kind: 'markdown' },
    { id: 'f-image', name: '이미지', kind: 'image' },
    { id: 'f-audio', name: '발음', kind: 'audio' }
  ],
  templates: [
    {
      id: 't-word-meaning',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [
        { field_id: 'f-word', style: 'title' },
        { field_id: 'f-example', style: 'body' }
      ],
      back: [
        { field_id: 'f-reading', style: 'body' },
        { field_id: 'f-meaning', style: 'title' },
        { field_id: 'f-example-meaning', style: 'secondary' },
        { field_id: 'f-image', style: 'body' },
        { field_id: 'f-audio', style: 'body' }
      ]
    },
    {
      id: 't-html',
      name: 'HTML',
      mode: 'html',
      front_html:
        '<header class="head"><div class="word">{{단어}}</div>{{#읽기}}<small>{{읽기}}</small>{{/읽기}}</header>',
      back_html:
        '<section class="answer">{{@앞면}}<div class="meaning">{{f:f-meaning}}</div>' +
        '{{^예문 해석}}<p class="empty">No example translation</p>{{/예문 해석}}' +
        '<footer>{{@덱}} · {{@태그}}</footer></section>'
    }
  ],
  css: `
.card { display: grid; }
.head h1 { font-size: 2rem; }
`
};

export const japaneseFields: Record<string, string> = {
  'f-word': '勉強',
  'f-reading': 'べんきょう',
  'f-meaning': '공부',
  'f-example': '毎日**勉強**する',
  'f-example-meaning': '',
  'f-image': `![](/media/${IMAGE_SHA})`,
  'f-audio': `[sound:${AUDIO_SHA}]`
};

export const renderCases: Array<{ name: string; input: RenderInput }> = [
  {
    name: 'basic',
    input: {
      noteType: 'basic',
      cardOrd: 0,
      fields: {
        front: '**Front** with `code`',
        back: 'Back with a [link](https://example.com)',
        memo: 'Memo *line*'
      }
    }
  },
  {
    name: 'basic-no-memo',
    input: {
      noteType: 'basic',
      cardOrd: 0,
      fields: { front: 'Only front', back: 'Only back', memo: '  ' }
    }
  },
  {
    name: 'reversed-ord0',
    input: {
      noteType: 'reversed',
      cardOrd: 0,
      fields: { front: 'one', back: 'two', memo: 'memo' }
    }
  },
  {
    name: 'reversed-ord1',
    input: {
      noteType: 'reversed',
      cardOrd: 1,
      fields: { front: 'one', back: 'two', memo: 'memo' }
    }
  },
  {
    name: 'cloze-ord1',
    input: {
      noteType: 'cloze',
      cardOrd: 1,
      fields: {
        text: 'The capital of France is {{c1::Paris}} ({{c1::Paris::city}}) near the {{c2::Seine}}.',
        memo: 'Geography'
      }
    }
  },
  {
    name: 'cloze-ord2',
    input: {
      noteType: 'cloze',
      cardOrd: 2,
      fields: {
        text: 'The capital of France is {{c1::Paris}} ({{c1::Paris::city}}) near the {{c2::Seine}}.',
        memo: 'Geography'
      }
    }
  },
  {
    name: 'type',
    input: {
      noteType: 'type',
      cardOrd: 0,
      fields: { front: 'What is 2 + 2?', answer: '4', memo: 'Basic arithmetic' }
    }
  },
  {
    name: 'custom-blocks',
    input: {
      noteType: 'jp-words',
      templateId: 't-word-meaning',
      fields: japaneseFields,
      definition: japaneseDefinition,
      deckName: '일본어 / 단어',
      tags: ['jlpt-n5', '매일']
    }
  },
  {
    name: 'custom-html',
    input: {
      noteType: 'jp-words',
      templateId: 't-html',
      fields: japaneseFields,
      definition: japaneseDefinition,
      deckName: '일본어 / 단어',
      tags: ['jlpt-n5', '매일']
    }
  }
];
