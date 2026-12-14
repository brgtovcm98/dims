import { describe, expect, it } from 'vitest';
import { BUILTIN_TYPES } from '../../server/db/seed.js';
import {
  BUILTIN_NOTE_TYPES,
  BUILTIN_NOTE_TYPE_IDS,
  builtinNoteType,
  isBuiltinNoteTypeId
} from './builtins.js';

describe('built-in note types', () => {
  it('matches the seed data installed as <id>@1 versions', () => {
    const fromSeed = BUILTIN_TYPES.map(({ id, name, definition }) => ({ id, name, definition }));
    const fromCore = BUILTIN_NOTE_TYPES.map(({ id, name, definition }) => ({
      id,
      name,
      definition
    }));

    expect(fromCore).toEqual(fromSeed);
  });

  it('keeps the reserved ids and immutable version ids', () => {
    expect(BUILTIN_NOTE_TYPE_IDS).toEqual(['basic', 'reversed', 'cloze', 'type']);
    for (const type of BUILTIN_NOTE_TYPES) {
      expect(type.versionId).toBe(`${type.id}@1`);
      expect(isBuiltinNoteTypeId(type.id)).toBe(true);
      expect(builtinNoteType(type.id)).toBe(type);
    }
    expect(isBuiltinNoteTypeId('custom')).toBe(false);
    expect(builtinNoteType('custom')).toBeUndefined();
  });

  it('defines the field and card layout from D 1절', () => {
    const fields = (id: string) =>
      builtinNoteType(id)?.definition.fields.map((field) => [field.id, field.kind, field.required]);

    expect(fields('basic')).toEqual([
      ['front', 'markdown', true],
      ['back', 'markdown', true],
      ['memo', 'markdown', false]
    ]);
    expect(fields('reversed')).toEqual(fields('basic'));
    expect(fields('cloze')).toEqual([
      ['text', 'markdown', true],
      ['memo', 'markdown', false]
    ]);
    expect(fields('type')).toEqual([
      ['front', 'markdown', true],
      ['answer', 'markdown', true],
      ['memo', 'markdown', false]
    ]);

    expect(builtinNoteType('basic')?.definition.sort_field_id).toBe('front');
    expect(builtinNoteType('cloze')?.definition.sort_field_id).toBe('text');
  });
});
