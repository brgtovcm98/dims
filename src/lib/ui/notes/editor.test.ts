import { describe, expect, it } from 'vitest';
import { builtinNoteType } from '../../core/notetype/builtins.js';
import { computeCards } from '../../core/cardgen/compute.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  emptyFields,
  insertText,
  isRequiredField,
  mediaReference,
  missingRequiredFields,
  nestedClozeFields,
  normalizeFieldValues,
  nextClozeOrdinal,
  parseTagInput,
  tagSuggestions,
  wrapCloze,
  wrapMarkdown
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
    expect(missingRequiredFields('custom-1', definition, { front: 'a', back: '  ' })).toEqual([
      'back'
    ]);
    expect(missingRequiredFields('custom-1', definition, { front: 'a', back: '**' })).toEqual([
      'back'
    ]);
    expect(
      missingRequiredFields('custom-1', definition, {
        front: 'a',
        back: '![](/media/' + 'a'.repeat(64) + ')'
      })
    ).toEqual([]);
  });

  it('gates built-in types by the B 4절 direction rules, not the definition required flags', () => {
    const basic = builtinNoteType('basic')!.definition;
    // `basic` with only the front filled saves (back/memo optional).
    expect(missingRequiredFields('basic', basic, { front: 'hello', back: '' })).toEqual([]);
    expect(missingRequiredFields('basic', basic, { front: '', back: 'world' })).toEqual(['front']);

    const type = builtinNoteType('type')!.definition;
    expect(missingRequiredFields('type', type, { front: 'q', answer: '' })).toEqual(['answer']);
    expect(missingRequiredFields('type', type, { front: 'q', answer: 'a', memo: '' })).toEqual([]);

    const cloze = builtinNoteType('cloze')!.definition;
    expect(missingRequiredFields('cloze', cloze, { text: '', memo: 'x' })).toEqual(['text']);
    expect(missingRequiredFields('cloze', cloze, { text: 'A {{c1::b}}' })).toEqual([]);

    // `reversed`: each face only gates its own direction; the 0-card check
    // blocks the save when both are empty.
    const reversed = builtinNoteType('reversed')!.definition;
    expect(missingRequiredFields('reversed', reversed, { front: 'a', back: '' })).toEqual([]);
    expect(missingRequiredFields('reversed', reversed, { front: '', back: '' })).toEqual([]);
  });

  it('allows saving a basic note without a back side (B 4절)', async () => {
    const basic = builtinNoteType('basic')!;
    const fields = { front: 'hello', back: '', memo: '' };
    expect(missingRequiredFields('basic', basic.definition, fields)).toEqual([]);
    const cards = await computeCards(
      { id: 'note-x', notetype: 'basic', fields },
      { id: basic.versionId, typeId: 'basic', definition: basic.definition }
    );
    expect(cards).toHaveLength(1);
  });

  it('marks the 필수 badge by the same gate (built-ins by direction rule)', () => {
    const basic = builtinNoteType('basic')!.definition;
    expect(isRequiredField('basic', basic.fields[0]!)).toBe(true); // front
    expect(isRequiredField('basic', basic.fields[1]!)).toBe(false); // back
    expect(isRequiredField('custom-1', definition.fields[1]!)).toBe(true);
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

  it('wraps the selection with Markdown markers for toolbar buttons', () => {
    expect(wrapMarkdown('hello world', 0, 5, 'bold')).toEqual({
      value: '**hello** world',
      caret: 9
    });
    expect(wrapMarkdown('hello world', 6, 11, 'italic')).toEqual({
      value: 'hello *world*',
      caret: 13
    });
    expect(wrapMarkdown('run code now', 4, 8, 'code')).toEqual({
      value: 'run `code` now',
      caret: 10
    });
  });

  it('inserts empty Markdown marker pairs with the caret between them', () => {
    expect(wrapMarkdown('abc', 3, 3, 'bold')).toEqual({ value: 'abc****', caret: 5 });
    expect(wrapMarkdown('abc', 1, 1, 'italic')).toEqual({ value: 'a**bc', caret: 2 });
    expect(wrapMarkdown('', 0, 0, 'code')).toEqual({ value: '``', caret: 1 });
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
