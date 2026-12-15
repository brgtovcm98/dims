import { describe, expect, it } from 'vitest';
import { validateNoteTypeDefinition } from '../../core/notetype/index.js';
import type { NoteRow, NoteTypeRow, NoteTypeVersionRow } from '../../client/db/tables.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  buildBlankDefinition,
  buildNoteTypeListItems,
  builtinTypeDescription,
  computeExcludedStats,
  definitionsEqual,
  FIELD_KIND_OPTIONS,
  fieldKindLabel,
  nextVersionNumber,
  prepareDefinitionForSave,
  splitNoteTypeListItems,
  summarizeVersionDiff,
  uniqueCloneName,
  userTypeMenuItems,
  versionNumber,
  versionSaveHeadline
} from './model.js';
import { diffVersions } from '../../core/notetype/index.js';

const NOW = 1_700_000_000_000;

function row(partial: Partial<NoteTypeRow> & { id: string }): NoteTypeRow {
  return {
    name: partial.id,
    current_version_id: `${partial.id}@1`,
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...partial
  };
}

function version(
  partial: Partial<NoteTypeVersionRow> & { id: string; type_id: string; definition: unknown }
): NoteTypeVersionRow {
  return {
    parent_id: null,
    created_at: NOW,
    device_id: null,
    server_seq: 0,
    ...partial
  };
}

function note(partial: Partial<NoteRow> & { id: string; notetype: string }): NoteRow {
  return {
    deck_id: 'deck-1',
    version_id: 'v1',
    fields: {},
    sort_text: '',
    checksum: 0,
    status: 'active',
    source: 'ui',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...partial
  };
}

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'f1', name: 'Front', kind: 'markdown', required: true },
    { id: 'f2', name: 'Back', kind: 'markdown', required: false }
  ],
  sort_field_id: 'f1',
  templates: [
    {
      id: 't1',
      name: '기본',
      mode: 'blocks',
      front: [{ field_id: 'f1', style: 'body' }],
      back: [{ field_id: 'f2', style: 'body' }]
    }
  ],
  css: ''
};

describe('note type list model', () => {
  it('counts fields, templates, active notes and derives version numbers', () => {
    const types = [
      row({ id: 'basic', name: '기본', current_version_id: 'basic@1' }),
      row({ id: 'custom', name: 'Words', current_version_id: 'v2' }),
      row({ id: 'old', name: 'Old', archived_at: NOW })
    ];
    const versions = [
      version({ id: 'basic@1', type_id: 'basic', definition }),
      version({ id: 'v1', type_id: 'custom', definition }),
      version({ id: 'v2', type_id: 'custom', parent_id: 'v1', definition })
    ];
    const notes = [
      note({ id: 'n1', notetype: 'custom', deleted_at: NOW }),
      note({ id: 'n2', notetype: 'custom' }),
      note({ id: 'n3', notetype: 'basic' })
    ];

    const items = buildNoteTypeListItems({ types, versions, notes });
    expect(items.map((item) => item.id)).toEqual(['basic', 'custom', 'old']);
    const custom = items.find((item) => item.id === 'custom')!;
    expect(custom).toMatchObject({
      builtin: false,
      fieldCount: 2,
      templateCount: 1,
      noteCount: 1,
      versionNumber: 2
    });
    expect(items.find((item) => item.id === 'basic')).toMatchObject({
      builtin: true,
      noteCount: 1
    });
    expect(items.find((item) => item.id === 'old')?.archived).toBe(true);

    expect(versionNumber(versions, 'v2')).toBe(2);
    expect(nextVersionNumber(versions, 'custom', 'v2')).toBe(3);
  });

  it('builds a valid blank definition with fresh ids and unique clone names', () => {
    let count = 0;
    const blank = buildBlankDefinition(() => `id-${++count}`);
    expect(blank.fields.map((field) => field.name)).toEqual(['앞면', '뒷면']);
    expect(blank.sort_field_id).toBe('id-1');
    expect(validateNoteTypeDefinition(blank).errors).toEqual([]);

    expect(uniqueCloneName(['Words'], 'Words')).toBe('Words 복제');
    expect(uniqueCloneName(['Words', 'Words 복제'], 'Words')).toBe('Words 복제 2');
  });

  it('compares definitions structurally without JSON allocation', () => {
    const clone = JSON.parse(JSON.stringify(definition)) as NoteTypeDefinition;
    expect(definitionsEqual(definition, clone)).toBe(true);
    expect(
      definitionsEqual(definition, {
        ...clone,
        fields: [{ ...clone.fields[0]!, name: 'Changed' }, clone.fields[1]!]
      })
    ).toBe(false);
    expect(
      definitionsEqual(definition, {
        ...clone,
        templates: [
          {
            ...clone.templates[0]!,
            mode: 'html',
            front_html: '<div>{{f:f1}}</div>',
            back_html: '<div>{{f:f2}}</div>'
          }
        ]
      })
    ).toBe(false);
    expect(definitionsEqual(definition, { ...clone, css: '.card {}' })).toBe(false);
  });

  it('trims field names and reports validation errors in Korean', () => {
    const prepared = prepareDefinitionForSave({
      ...definition,
      fields: [
        { id: 'f1', name: '  Front  ', kind: 'markdown', required: true },
        { id: 'f2', name: 'Front', kind: 'markdown', required: false }
      ]
    });
    expect(prepared.definition.fields[0]?.name).toBe('Front');
    expect(prepared.errors).toContain('필드 표시 이름이 중복되었습니다.');
  });
});

describe('P09/P11 summary helpers', () => {
  it('summarizes changed and excluded fields/templates for the confirm dialog', () => {
    const from: NoteTypeDefinition = {
      ...definition,
      fields: [
        { id: 'f1', name: 'Front', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false },
        { id: 'f3', name: 'Old', kind: 'markdown', required: false }
      ],
      templates: [
        ...definition.templates,
        {
          id: 't2',
          name: 'Old template',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f3', style: 'body' }]
        }
      ]
    };
    const to: NoteTypeDefinition = {
      ...definition,
      fields: [
        { id: 'f1', name: 'Word', kind: 'markdown', required: true },
        { id: 'f2', name: 'Back', kind: 'markdown', required: false }
      ]
    };
    const summary = summarizeVersionDiff(diffVersions(from, to), from, to);
    expect(summary.changedLines).toEqual(
      expect.arrayContaining([
        '필드 삭제: Old',
        '필드 변경: Word (이름 "Front" → "Word")',
        '템플릿 삭제: Old template'
      ])
    );
    expect(summary.excludedFields.map((item) => item.id)).toEqual(['f3']);
    expect(summary.excludedTemplates.map((item) => item.id)).toEqual(['t2']);
  });

  it('counts notes with values in removed fields and active cards in removed templates', () => {
    const stats = computeExcludedStats({
      notes: [
        note({ id: 'n1', notetype: 'custom', fields: { f3: 'keep?', f4: '' } }),
        note({ id: 'n2', notetype: 'custom', fields: { f3: '   ' } }),
        note({ id: 'n3', notetype: 'custom', fields: { f3: 'value' }, deleted_at: NOW })
      ],
      cards: [
        {
          id: 'c1',
          note_id: 'n1',
          template_id: 't2',
          card_ord: 0,
          deck_id: 'deck-1',
          state: 0,
          due_at: NOW,
          stability: null,
          stability_fast: null,
          difficulty: null,
          step: 0,
          reps: 0,
          lapses: 0,
          last_review_at: null,
          suspended: 0,
          buried_until: null,
          model_version: 'FSRS-7',
          created_at: NOW,
          updated_at: NOW,
          deleted_at: null,
          device_id: null,
          server_seq: 0
        },
        {
          id: 'c2',
          note_id: 'n2',
          template_id: 't2',
          card_ord: 0,
          deck_id: 'deck-1',
          state: 0,
          due_at: NOW,
          stability: null,
          stability_fast: null,
          difficulty: null,
          step: 0,
          reps: 0,
          lapses: 0,
          last_review_at: null,
          suspended: 0,
          buried_until: null,
          model_version: 'FSRS-7',
          created_at: NOW,
          updated_at: NOW,
          deleted_at: NOW,
          device_id: null,
          server_seq: 0
        }
      ],
      fields: [{ id: 'f3', name: 'Old', kind: 'markdown', required: false }],
      templates: [
        definition.templates[0]!,
        {
          id: 't2',
          name: 'Old template',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f3', style: 'body' }]
        }
      ]
    });
    expect(stats.fields[0]?.noteCount).toBe(1);
    expect(stats.templates[0]?.noteCount).toBe(0);
    expect(stats.templates[1]?.noteCount).toBe(1);
  });
});

describe('C11a note type list and field helpers', () => {
  it('splits custom, built-in and archived items into sections and orders built-ins', () => {
    const types = [
      row({ id: 'basic', name: '기본' }),
      row({ id: 'type', name: '입력형' }),
      row({ id: 'reversed', name: '양방향' }),
      row({ id: 'cloze', name: '빈칸 채우기' }),
      row({ id: 'custom', name: 'Custom' }),
      row({ id: 'old', name: 'Old', archived_at: NOW })
    ];
    const versions = types.map((type) =>
      version({ id: type.current_version_id, type_id: type.id, definition })
    );
    const sections = splitNoteTypeListItems(
      buildNoteTypeListItems({ types, versions, notes: [note({ id: 'n1', notetype: 'custom' })] })
    );
    expect(sections.custom.map((item) => item.id)).toEqual(['custom']);
    expect(sections.builtin.map((item) => item.id)).toEqual(['basic', 'reversed', 'cloze', 'type']);
    expect(sections.archived.map((item) => item.id)).toEqual(['old']);
    expect(builtinTypeDescription('basic')).toBe('앞면과 뒷면을 한 방향으로 학습합니다.');
    expect(builtinTypeDescription('cloze')).toBe('문장 속 빈칸을 떠올립니다.');
  });

  it('lists the user type menu items with the delete gate', () => {
    expect(userTypeMenuItems({ noteCount: 0 }, false)).toEqual([
      { action: 'rename', label: '이름 변경', disabled: false },
      { action: 'duplicate', label: '복제', disabled: false },
      { action: 'delete', label: '삭제', disabled: false }
    ]);
    const blocked = userTypeMenuItems({ noteCount: 2 }, false);
    expect(blocked[2]).toMatchObject({ action: 'delete', label: '삭제', disabled: true });
    expect(blocked[2]?.title).toContain('삭제할 수 없습니다');
    expect(userTypeMenuItems({ noteCount: 0 }, true).every((item) => item.disabled)).toBe(true);
  });

  it('uses Korean field kind display labels while keeping the stored values', () => {
    expect(FIELD_KIND_OPTIONS).toEqual([
      { value: 'markdown', label: '텍스트' },
      { value: 'image', label: '이미지' },
      { value: 'audio', label: '오디오' }
    ]);
    expect(fieldKindLabel('markdown')).toBe('텍스트');
    expect(fieldKindLabel('image')).toBe('이미지');
    expect(fieldKindLabel('audio')).toBe('오디오');
  });

  it('builds the D11 save headline with the type name and version transition', () => {
    expect(
      versionSaveHeadline({ typeName: '일본어 단어', currentVersion: 2, nextVersion: 3 })
    ).toBe('일본어 단어 · v2 → v3');
  });
});
