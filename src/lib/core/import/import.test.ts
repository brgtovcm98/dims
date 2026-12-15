import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { IMPORT_MAX_COLUMNS, IMPORT_MAX_EMPTY_ROWS, IMPORT_MAX_ROWS } from '../../shared/limits.js';
import {
  ImportLimitError,
  analyzeImportRows,
  applyImportDuplicateRules,
  decodeUtf8,
  detectDelimiter,
  parseCsvRows,
  parseImportDocument,
  serializeCsv,
  suggestMapping,
  validateImportMapping
} from './index.js';
import type { ImportOptions } from '../../shared/schema/import.js';

const BASIC_BOM_CSV =
  '\uFEFFfront,back,tag\nりんご,apple,"fruit, food"\n"Question, one?","Line one\nLine two",jp\n\n';
const QUOTED_NEWLINE_CSV =
  'front,back,memo\n"Hello, world","First line\nSecond line","memo with ""quote"""\n"A;B; C",plain,\n\n';
const HEADERLESS_TSV = '猫\tcat\n犬\tdog\n';
const SEMICOLON_CSV = 'front;back;tag\nuno;one;numbers\ndos;two;numbers\n';
const PIPE_TXT = 'front|back|memo\nalpha|first|note one\nbeta|second|\n';
const DUPLICATES_ERRORS_CSV =
  'front,back,tag\nrepeat,first,dup\nrepeat,second,dup\n,missing-front,err\nonly-front\nrepeat,later,match\nunique,last,ok\nunique,extra-column,junk,extra\n';

const basicDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'back', name: '뒷면', kind: 'markdown', required: true },
    { id: 'memo', name: '메모', kind: 'markdown', required: false }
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
};

const customDefinition: NoteTypeDefinition = {
  fields: [
    { id: 'word', name: '단어', kind: 'markdown', required: true },
    { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
    { id: 'example', name: '예문', kind: 'markdown', required: false }
  ],
  sort_field_id: 'word',
  templates: [
    {
      id: 't1',
      name: '단어 → 뜻',
      mode: 'blocks',
      front: [{ field_id: 'word', style: 'body' }],
      back: [{ field_id: 'meaning', style: 'body' }]
    }
  ],
  css: ''
};

function options(overrides: Partial<ImportOptions> = {}): ImportOptions {
  return {
    delimiter: 'auto',
    has_header: true,
    notetype_id: 'basic',
    version_id: 'basic@1',
    deck_id: 'deck-1',
    tags: [],
    mapping: [
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' }
    ],
    duplicate: 'skip',
    ...overrides
  };
}

describe('core/import parsing (D 5절, D 6절)', () => {
  it('strips a UTF-8 BOM and ignores an empty trailing row', () => {
    const bytes = new TextEncoder().encode(BASIC_BOM_CSV);
    const text = decodeUtf8(bytes);
    expect(text).not.toBeNull();
    const doc = parseImportDocument(text!, { delimiter: 'auto', has_header: true });
    expect(doc.delimiter).toBe('comma');
    expect(doc.header).toEqual(['front', 'back', 'tag']);
    expect(doc.columns).toEqual([
      { index: 0, header: 'front' },
      { index: 1, header: 'back' },
      { index: 2, header: 'tag' }
    ]);
    expect(doc.rows).toHaveLength(2);
    expect(doc.rows[0].row_number).toBe(2);
    expect(doc.rows[0].cells).toEqual(['りんご', 'apple', 'fruit, food']);
    expect(doc.rows[1].cells).toEqual(['Question, one?', 'Line one\nLine two', 'jp']);
  });

  it('keeps quoted delimiters, newlines and escaped quotes', () => {
    const text = QUOTED_NEWLINE_CSV;
    const doc = parseImportDocument(text, { delimiter: 'auto', has_header: true });
    expect(doc.delimiter).toBe('comma');
    expect(doc.rows).toHaveLength(2);
    expect(doc.rows[0].cells).toEqual([
      'Hello, world',
      'First line\nSecond line',
      'memo with "quote"'
    ]);
    expect(doc.rows[1].cells).toEqual(['A;B; C', 'plain', '']);
  });

  it('handles headerless files', () => {
    const text = HEADERLESS_TSV;
    const doc = parseImportDocument(text, { delimiter: 'auto', has_header: false });
    expect(doc.delimiter).toBe('tab');
    expect(doc.header).toBeNull();
    expect(doc.columns).toEqual([
      { index: 0, header: null },
      { index: 1, header: null }
    ]);
    expect(doc.rows[0].row_number).toBe(1);
    expect(doc.rows[0].cells).toEqual(['猫', 'cat']);
  });

  it('detects all four delimiters from the first 20 rows', () => {
    expect(detectDelimiter(BASIC_BOM_CSV)).toBe('comma');
    expect(detectDelimiter(SEMICOLON_CSV)).toBe('semicolon');
    expect(detectDelimiter(PIPE_TXT)).toBe('pipe');
    expect(detectDelimiter(HEADERLESS_TSV)).toBe('tab');
  });

  it('ignores delimiters inside quotes during detection', () => {
    const text = 'front,back\n"a,b,c,d;e;f|g",x\n"1,2,3,4",y\n';
    expect(detectDelimiter(text)).toBe('comma');
    const tabText = 'front\tback\n"a,b,c",\t"x;y;z"\n';
    expect(detectDelimiter(tabText)).toBe('tab');
  });

  it('rejects non-UTF-8 bytes', () => {
    expect(decodeUtf8(new Uint8Array([0xff, 0xfe, 0x00, 0x41]))).toBeNull();
    expect(decodeUtf8(new Uint8Array([0x61, 0xc3, 0x28]))).toBeNull();
  });

  it('stops during the pre-scan on row and column limit violations', () => {
    const manyRows = [
      'front,back',
      ...Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `f${i},b${i}`)
    ].join('\n');
    expect(() => parseImportDocument(manyRows, { delimiter: 'comma', has_header: true })).toThrow(
      ImportLimitError
    );
    try {
      parseImportDocument(manyRows, { delimiter: 'comma', has_header: true });
    } catch (error) {
      expect(error).toMatchObject({ limit: 'rows', max: IMPORT_MAX_ROWS });
    }

    const blankFlood = '\n'.repeat(3_000_000);
    expect(() => parseImportDocument(blankFlood, { delimiter: 'comma', has_header: true })).toThrow(
      ImportLimitError
    );
    expect(() =>
      parseImportDocument('\n'.repeat(IMPORT_MAX_EMPTY_ROWS + 1), {
        delimiter: 'comma',
        has_header: true
      })
    ).toThrow(ImportLimitError);

    const columnBomb = `${Array.from({ length: IMPORT_MAX_COLUMNS + 2 }, (_, i) => `c${i}`).join(',')}\na,b\n`;
    try {
      parseImportDocument(columnBomb, { delimiter: 'comma', has_header: true });
      throw new Error('expected limit error');
    } catch (error) {
      expect(error).toBeInstanceOf(ImportLimitError);
      expect(error).toMatchObject({ limit: 'columns', max: IMPORT_MAX_COLUMNS });
    }
  });

  it('accepts exactly the row limit plus trailing blank lines and a large single cell', () => {
    const exactRows = [
      'front,back',
      ...Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => `f${i},${i}`)
    ].join('\n');
    for (const blankLines of [0, 1, 2, 5, 100]) {
      const text = exactRows + '\n'.repeat(blankLines);
      const doc = parseImportDocument(text, { delimiter: 'comma', has_header: true });
      expect(doc.rows).toHaveLength(IMPORT_MAX_ROWS);
    }
    const headerless = Array.from({ length: IMPORT_MAX_ROWS }, (_, i) => `f${i},${i}`).join('\n');
    expect(
      parseImportDocument(`${headerless}\n\n\n`, {
        delimiter: 'comma',
        has_header: false
      }).rows
    ).toHaveLength(IMPORT_MAX_ROWS);
    expect(() =>
      parseImportDocument(`${exactRows}\n${IMPORT_MAX_ROWS + 1}th,row`, {
        delimiter: 'comma',
        has_header: true
      })
    ).toThrow(ImportLimitError);

    const bigCell = 'x'.repeat(1_000_000);
    const big = parseImportDocument(`front,back\n${bigCell},b\n`, {
      delimiter: 'comma',
      has_header: true
    });
    expect(big.rows).toHaveLength(1);
    expect(big.rows[0].cells).toEqual([bigCell, 'b']);
  });

  it('handles an unterminated quote without hanging or crashing', () => {
    const doc = parseImportDocument('front,back\n"unterminated,rest', {
      delimiter: 'comma',
      has_header: true
    });
    expect(doc.rows).toHaveLength(1);
    expect(doc.rows[0].cells.join('')).toContain('unterminated');
  });

  it('neutralizes CSV formula cells including headers and preserves plain signed numbers', () => {
    const csv = serializeCsv([
      [
        '=header',
        '+plus',
        '-minus',
        '@at',
        '\ttab',
        '\rcr',
        'safe',
        "'quoted",
        '-5',
        '+3',
        '-1.5',
        '-5a',
        '=1+1',
        '+81 90-1234-5678'
      ]
    ]);
    const rows = parseCsvRows(csv, 'comma');
    expect(rows).toEqual([
      [
        "'=header",
        "'+plus",
        "'-minus",
        "'@at",
        "'\ttab",
        "'\rcr",
        'safe',
        "'quoted",
        '-5',
        '+3',
        '-1.5',
        "'-5a",
        "'=1+1",
        "'+81 90-1234-5678"
      ]
    ]);
  });
});

describe('core/import mapping (D 5절)', () => {
  it('auto-maps built-in field ids, display names and aliases', () => {
    const columns = [
      { index: 0, header: '앞면' },
      { index: 1, header: 'back' },
      { index: 2, header: '태그' },
      { index: 3, header: 'other' }
    ];
    expect(suggestMapping(columns, basicDefinition, 'basic')).toEqual([
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' },
      { kind: 'ignore' }
    ]);

    const tagColumns = [
      { index: 0, header: 'front' },
      { index: 1, header: '뒷면' },
      { index: 2, header: 'tag' }
    ];
    expect(suggestMapping(tagColumns, basicDefinition, 'basic')).toEqual([
      { kind: 'field', field_id: 'front' },
      { kind: 'field', field_id: 'back' },
      { kind: 'tags' }
    ]);
  });

  it('auto-maps custom types only on a unique display-name match', () => {
    const columns = [
      { index: 0, header: '단어' },
      { index: 1, header: '뜻' },
      { index: 2, header: 'front' },
      { index: 3, header: '예문' }
    ];
    expect(suggestMapping(columns, customDefinition, 'custom-1')).toEqual([
      { kind: 'field', field_id: 'word' },
      { kind: 'field', field_id: 'meaning' },
      { kind: 'ignore' },
      { kind: 'field', field_id: 'example' }
    ]);

    const ambiguous: NoteTypeDefinition = {
      ...customDefinition,
      fields: [
        { id: 'a', name: '같은 이름', kind: 'markdown', required: true },
        { id: 'b', name: '같은 이름', kind: 'markdown', required: false }
      ]
    };
    expect(suggestMapping([{ index: 0, header: '같은 이름' }], ambiguous, 'custom-1')).toEqual([
      { kind: 'ignore' }
    ]);
  });

  it('auto-maps only one column to the same field', () => {
    const columns = [
      { index: 0, header: 'front' },
      { index: 1, header: '앞면' },
      { index: 2, header: 'back' }
    ];
    expect(suggestMapping(columns, basicDefinition, 'basic')).toEqual([
      { kind: 'field', field_id: 'front' },
      { kind: 'ignore' },
      { kind: 'field', field_id: 'back' }
    ]);
  });

  it('rejects duplicate field links, unknown fields, wrong length and missing required fields', () => {
    const duplicate = validateImportMapping({
      definition: basicDefinition,
      notetype_id: 'basic',
      column_count: 2,
      mapping: [
        { kind: 'field', field_id: 'back' },
        { kind: 'field', field_id: 'back' }
      ]
    });
    expect(duplicate.ok).toBe(false);
    expect(duplicate.errors.map((error) => error.code)).toEqual([
      'duplicate_field',
      'missing_required_field'
    ]);

    const unknown = validateImportMapping({
      definition: basicDefinition,
      notetype_id: 'basic',
      column_count: 1,
      mapping: [{ kind: 'field', field_id: 'nope' }]
    });
    expect(unknown.errors.map((error) => error.code)).toContain('unknown_field');
    expect(unknown.errors.map((error) => error.code)).toContain('missing_required_field');

    const length = validateImportMapping({
      definition: basicDefinition,
      notetype_id: 'basic',
      column_count: 3,
      mapping: [
        { kind: 'field', field_id: 'front' },
        { kind: 'field', field_id: 'back' }
      ]
    });
    expect(length.errors.map((error) => error.code)).toContain('mapping_length');

    const typeMissingAnswer = validateImportMapping({
      definition: {
        ...basicDefinition,
        fields: [
          ...basicDefinition.fields,
          { id: 'answer', name: '정답', kind: 'markdown', required: true }
        ]
      },
      notetype_id: 'type',
      column_count: 2,
      mapping: [
        { kind: 'field', field_id: 'front' },
        { kind: 'field', field_id: 'back' }
      ]
    });
    expect(typeMissingAnswer.errors).toEqual([
      expect.objectContaining({ code: 'missing_required_field', field_id: 'answer' })
    ]);

    const customMissing = validateImportMapping({
      definition: customDefinition,
      notetype_id: 'custom-1',
      column_count: 1,
      mapping: [{ kind: 'field', field_id: 'word' }]
    });
    expect(customMissing.errors).toEqual([
      expect.objectContaining({ code: 'missing_required_field', field_id: 'meaning' })
    ]);
  });
});

describe('core/import row validation (D 5절)', () => {
  it('warns on short and extra rows, parses tags and flags empty required fields', async () => {
    const text = DUPLICATES_ERRORS_CSV;
    const document = parseImportDocument(text, { delimiter: 'auto', has_header: true });
    const result = await analyzeImportRows({
      document,
      options: options({ tags: ['Common'] }),
      definition: basicDefinition
    });

    expect(result.rows).toHaveLength(7);
    expect(result.rows[0]).toMatchObject({
      row_number: 2,
      action: 'add',
      cards: 1,
      fields: { front: 'repeat', back: 'first', memo: '' },
      tags: ['common', 'dup']
    });

    const shortRow = result.rows[3];
    expect(shortRow).toMatchObject({
      row_number: 5,
      action: 'add',
      cards: 1,
      fields: { front: 'only-front', back: '', memo: '' },
      tags: ['common']
    });
    expect(shortRow.warnings).toEqual(['missing_columns:2']);

    const errorRow = result.rows[2];
    expect(errorRow.action).toBe('error');
    expect(errorRow.cards).toBe(0);
    expect(errorRow.errors).toEqual([{ field_id: 'front', reason: 'required' }]);

    const extraRow = result.rows[6];
    expect(extraRow.action).toBe('add');
    expect(extraRow.warnings).toEqual(['extra_columns:1']);
    expect(extraRow.cells).toEqual(['unique', 'extra-column', 'junk']);
  });

  it('applies same-file and existing-note duplicate skipping or add mode', async () => {
    const text = DUPLICATES_ERRORS_CSV;
    const document = parseImportDocument(text, { delimiter: 'auto', has_header: true });
    const base = await analyzeImportRows({
      document,
      options: options(),
      definition: basicDefinition
    });
    const repeatChecksum = base.rows[0].checksum;
    expect(repeatChecksum).toBeTypeOf('number');

    const skip = applyImportDuplicateRules(base.rows, new Set([repeatChecksum!]), 'skip');
    expect(skip.rows.map((row) => row.action)).toEqual([
      'skip',
      'skip',
      'error',
      'add',
      'skip',
      'add',
      'skip'
    ]);
    expect(skip.rows[6].cards).toBe(0);
    expect(skip.totals).toEqual({
      notes_to_add: 2,
      cards_to_create: 2,
      skipped: 4,
      errors: 1,
      warnings: 2
    });

    const add = applyImportDuplicateRules(base.rows, new Set([repeatChecksum!]), 'add');
    expect(add.rows.map((row) => row.action)).toEqual([
      'add',
      'add',
      'error',
      'add',
      'add',
      'add',
      'add'
    ]);
    expect(add.totals.notes_to_add).toBe(6);
    expect(add.totals.cards_to_create).toBe(6);
    expect(add.totals.skipped).toBe(0);
    expect(add.totals.errors).toBe(1);
  });

  it('validates custom required fields and zero-card rows', async () => {
    const document = parseImportDocument('단어,뜻\nりんご,\nみかん,orange\n', {
      delimiter: 'auto',
      has_header: true
    });
    const result = await analyzeImportRows({
      document,
      options: options({
        notetype_id: 'custom-1',
        version_id: 'custom-1@v1',
        mapping: [
          { kind: 'field', field_id: 'word' },
          { kind: 'field', field_id: 'meaning' }
        ]
      }),
      definition: customDefinition
    });
    expect(result.rows[0].action).toBe('error');
    expect(result.rows[0].errors).toEqual([{ field_id: 'meaning', reason: 'required' }]);
    expect(result.rows[1].action).toBe('add');
    expect(result.rows[1].cards).toBe(1);

    const cloze = parseImportDocument('내용\nplain text without cloze\n', {
      delimiter: 'auto',
      has_header: true
    });
    const clozeResult = await analyzeImportRows({
      document: cloze,
      options: options({
        notetype_id: 'cloze',
        version_id: 'cloze@1',
        mapping: [{ kind: 'field', field_id: 'text' }]
      }),
      definition: {
        ...basicDefinition,
        fields: [{ id: 'text', name: '내용', kind: 'markdown', required: true }],
        sort_field_id: 'text',
        templates: [
          {
            id: 'default',
            name: '기본',
            mode: 'blocks',
            front: [{ field_id: 'text', style: 'body' }],
            back: [{ field_id: 'text', style: 'body' }]
          }
        ]
      }
    });
    expect(clozeResult.rows[0].action).toBe('error');
    expect(clozeResult.rows[0].errors).toEqual([{ field_id: null, reason: 'no_cards' }]);
  });
});
