import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  emptyFields,
  insertText,
  mediaReference,
  missingRequiredFields,
  nestedClozeFields,
  normalizeFieldValues,
  nextClozeOrdinal,
  parseTagInput,
  tagSuggestions,
  wrapCloze
} from './editor.js';

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'back', name: '뒷면', kind: 'markdown', required: true },
    { id: 'memo', name: '메모', kind: 'markdown', required: false },
    { id: 'image', name: '이미지', kind: 'image', required: false }
  ],
  sort_field_id: 'front',
  templates: [
    {
      id: 't1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    }
  ],
  css: ''
};

describe('field state', () => {
  it('builds empty fields and drops unknown keys', () => {
    expect(emptyFields(definition)).toEqual({ front: '', back: '', memo: '', image: '' });
    expect(
      normalizeFieldValues(definition, { front: 'a', back: 1 as never, unknown: 'x' })
    ).toEqual({ front: 'a', back: '', memo: '', image: '' });
  });

  it('reports missing required fields using the shared value judgment', () => {
    expect(missingRequiredFields(definition, { front: 'a', back: '  ' })).toEqual(['back']);
    expect(missingRequiredFields(definition, { front: 'a', back: '**' })).toEqual(['back']);
    expect(
      missingRequiredFields(definition, { front: 'a', back: '![](/media/' + 'a'.repeat(64) + ')' })
    ).toEqual([]);
  });

  it('reports nested cloze only in markdown fields', () => {
    expect(
      nestedClozeFields(definition, {
        front: '{{c1::a {{c2::b}}}}',
        back: 'plain',
        memo: ''
      })
    ).toEqual(['front']);
  });
});

describe('text insertion', () => {
  it('inserts at the caret and reports the new caret', () => {
    expect(insertText('hello', 5, 5, ' world')).toEqual({
      value: 'hello world',
      caret: 11
    });
    expect(insertText('hello', 0, 5, 'bye')).toEqual({ value: 'bye', caret: 3 });
  });

  it('wraps the selection as the next cloze', () => {
    expect(nextClozeOrdinal('{{c1::a}} {{c3::b}}')).toBe(4);
    expect(wrapCloze('word here', 0, 4)).toEqual({
      value: '{{c1::word}} here',
      caret: 12
    });
    expect(wrapCloze('', 0, 0)).toEqual({ value: '{{c1::정답}}', caret: 10 });
  });

  it('builds media references per D 4절', () => {
    const sha = 'b'.repeat(64);
    expect(mediaReference('image', sha)).toBe(`![첨부](/media/${sha})`);
    expect(mediaReference('audio', sha)).toBe(`[sound:${sha}]`);
  });
});

describe('tags', () => {
  it('parses whitespace/comma separated input with normalization', () => {
    expect(parseTagInput(' English::Phrasal Verbs,  english::phrasal_verbs ')).toEqual([
      'english::phrasal_verbs'
    ]);
  });

  it('suggests prefix matches first', () => {
    const tags = ['english', 'english::verbs', 'other', 'aenglish'];
    expect(tagSuggestions(tags, 'eng')).toEqual(['english', 'english::verbs', 'aenglish']);
    expect(tagSuggestions(tags, '   ')).toEqual([]);
  });
});
