import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition, NoteTypeTemplate } from '../../shared/types.js';
import { customCardId } from '../ids/uuidv5.js';
import { cloneDefinitionWithNewIds } from './clone.js';
import { templatesReferencingField } from './template.js';
import { validateFieldName } from './validate.js';
import { diffVersions, planVersionApply } from './version-diff.js';

const field = (id: string, name: string, required = true) => ({
  id,
  name,
  kind: 'markdown' as const,
  required
});

const blocks = (
  id: string,
  name: string,
  frontField: string,
  backField: string
): NoteTypeTemplate => ({
  id,
  name,
  mode: 'blocks',
  front: [{ field_id: frontField, style: 'body' }],
  back: [{ field_id: backField, style: 'body' }]
});

function definition(overrides: Partial<NoteTypeDefinition> = {}): NoteTypeDefinition {
  return {
    fields: [field('f1', 'Front'), field('f2', 'Back')],
    sort_field_id: 'f1',
    templates: [blocks('t1', 'Forward', 'f1', 'f2')],
    css: '',
    ...overrides
  };
}

describe('diffVersions', () => {
  it('reports no change for structurally equal definitions', () => {
    const diff = diffVersions(definition(), definition());
    expect(diff.changed).toBe(false);
    expect(diff.fields.orderChanged).toBe(false);
    expect(diff.excluded).toEqual({ fields: [], templates: [] });
  });

  it('reports changed/added/removed fields, order, sort field, templates and css', () => {
    const from = definition({
      templates: [blocks('t1', 'Forward', 'f1', 'f2'), blocks('t2', 'Old', 'f1', 'f2')]
    });
    const to = definition({
      fields: [
        field('f2', 'Back renamed', false),
        field('f1', 'Front'),
        field('f3', 'Extra', false)
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: 'Forward',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'title' }],
          back: [{ field_id: 'f2', style: 'body' }]
        },
        blocks('t3', 'New', 'f1', 'f3')
      ],
      css: '.card { color: red; }'
    });
    const diff = diffVersions(from, to);
    expect(diff.changed).toBe(true);
    expect(diff.fields.added.map((item) => item.id)).toEqual(['f3']);
    expect(diff.fields.removed).toEqual([]);
    expect(diff.fields.changed.map((item) => item.id)).toEqual(['f2']);
    expect(diff.fields.orderChanged).toBe(true);
    expect(diff.templates.removed.map((item) => item.id)).toEqual(['t2']);
    expect(diff.templates.added.map((item) => item.id)).toEqual(['t3']);
    expect(diff.templates.changed.map((item) => item.id)).toEqual(['t1']);
    expect(diff.cssChanged).toBe(true);

    const fromWithRemoved = definition({
      fields: [field('f1', 'Front'), field('f2', 'Back'), field('f4', 'Removed', false)]
    });
    const removedDiff = diffVersions(fromWithRemoved, definition());
    expect(removedDiff.changed).toBe(true);
    expect(removedDiff.fields.removed.map((item) => item.id)).toEqual(['f4']);
    expect(removedDiff.fields.removed[0]).toMatchObject({ name: 'Removed', required: false });
    expect(removedDiff.fields.added).toEqual([]);
    expect(removedDiff.fields.changed).toEqual([]);
    expect(removedDiff.excluded.fields.map((item) => item.id)).toEqual(['f4']);
  });

  it('reports sort field and template content changes', () => {
    const from = definition();
    const to = definition({
      fields: [field('f1', 'Front'), field('f2', 'Back')],
      sort_field_id: 'f2',
      templates: [
        {
          id: 't1',
          name: 'Forward',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f2', style: 'secondary' }]
        }
      ]
    });
    const diff = diffVersions(from, to);
    expect(diff.sortField).toEqual({ from: 'f1', to: 'f2' });
    expect(diff.templates.changed[0]?.changes).toContain('content');
  });
});

describe('planVersionApply (D11)', () => {
  it('moves values by field id and keeps/drops/creates cards by template id', async () => {
    const from = definition({
      fields: [field('f1', 'Term'), field('f2', 'Meaning', false), field('f3', 'Old', false)],
      templates: [
        blocks('t1', 'Term → Meaning', 'f1', 'f2'),
        blocks('t2', 'Old template', 'f1', 'f3'),
        {
          id: 't3',
          name: 'Meaning → Term',
          mode: 'blocks',
          front: [{ field_id: 'f2', style: 'body' }],
          back: [{ field_id: 'f1', style: 'body' }]
        }
      ]
    });
    const to = definition({
      fields: [
        field('f1', 'Word'),
        field('f2', 'Definition', false),
        field('f4', 'Example', false)
      ],
      templates: [
        blocks('t1', 'Term → Meaning', 'f1', 'f2'),
        blocks('t4', 'New template', 'f1', 'f4')
      ]
    });

    const noteId = '0195c5c0-0000-7000-8000-000000000001';
    const t1Id = await customCardId(noteId, 't1');
    const t2Id = await customCardId(noteId, 't2');
    const t3Id = await customCardId(noteId, 't3');
    const plan = await planVersionApply(
      {
        id: noteId,
        notetype: 'custom',
        fields: { f1: 'hello', f2: 'world', f3: 'old value' }
      },
      { id: 'v1', definition: from },
      { id: 'v2', definition: to },
      [
        { id: t1Id, deletedAt: null },
        { id: t2Id, deletedAt: null },
        { id: t3Id, deletedAt: null }
      ]
    );

    expect(plan.fields).toEqual({ f1: 'hello', f2: 'world', f4: '' });
    expect(plan.missingRequired).toEqual([]);
    expect(plan.droppedFields).toEqual([{ fieldId: 'f3', name: 'Old', value: 'old value' }]);
    expect(plan.cards).toEqual({
      create: [],
      revive: [],
      keep: [t1Id],
      drop: [t2Id, t3Id]
    });
  });

  it('creates and revives cards from template ids, and lists missing required fields', async () => {
    const from = definition({
      fields: [field('f1', 'Front')],
      sort_field_id: 'f1',
      templates: [blocks('t1', 'Forward', 'f1', 'f1')]
    });
    const to = definition({
      fields: [field('f1', 'Front'), field('f2', 'Back', true)],
      sort_field_id: 'f1',
      templates: [blocks('t1', 'Forward', 'f1', 'f2'), blocks('t2', 'Reverse', 'f2', 'f1')]
    });
    const noteId = '0195c5c0-0000-7000-8000-000000000002';
    const t1Id = await customCardId(noteId, 't1');
    const t2Id = await customCardId(noteId, 't2');

    const missing = await planVersionApply(
      { id: noteId, notetype: 'custom', fields: { f1: 'front' } },
      { id: 'v1', definition: from },
      { id: 'v2', definition: to },
      [{ id: t1Id, deletedAt: null }]
    );
    expect(missing.missingRequired).toEqual(['f2']);
    expect(missing.cards.create).toEqual([]);
    expect(missing.cards.drop).toEqual([t1Id]);

    const ready = await planVersionApply(
      { id: noteId, notetype: 'custom', fields: { f1: 'front', f2: 'back' } },
      { id: 'v1', definition: from },
      { id: 'v2', definition: to },
      [
        { id: t1Id, deletedAt: null },
        { id: t2Id, deletedAt: 123 }
      ]
    );
    expect(ready.missingRequired).toEqual([]);
    expect(ready.cards.keep).toEqual([t1Id]);
    expect(ready.cards.create).toEqual([]);
    expect(ready.cards.revive).toEqual([t2Id]);

    const bothNew = await planVersionApply(
      { id: noteId, notetype: 'custom', fields: { f1: 'front', f2: 'back' } },
      { id: 'v1', definition: from },
      { id: 'v2', definition: to }
    );
    expect(bothNew.cards.create.sort()).toEqual([t1Id, t2Id].sort());
  });
});

describe('cloneDefinitionWithNewIds', () => {
  it('rewrites fields, sort field, block references and stored HTML references', () => {
    let counter = 0;
    const newId = () => `new-${++counter}`;
    const source = definition({
      fields: [field('f1', 'Front'), field('f2', 'Back', false)],
      sort_field_id: 'f1',
      templates: [
        blocks('t1', 'Blocks', 'f1', 'f2'),
        {
          id: 't2',
          name: 'HTML',
          mode: 'html',
          front_html: '{{f:f1}} {{#f:f1}}x{{/f:f1}}',
          back_html: '{{^f:f2}}none{{/f:f2}} {{Front}}'
        }
      ],
      css: '.x { color: blue; }'
    });

    const cloned = cloneDefinitionWithNewIds(source, newId);

    expect(cloned.fields.map((item) => item.id)).toEqual(['new-1', 'new-2']);
    expect(cloned.fields.map((item) => item.name)).toEqual(['Front', 'Back']);
    expect(cloned.sort_field_id).toBe('new-1');
    expect(cloned.templates.map((item) => item.id)).toEqual(['new-3', 'new-4']);
    const blocksTemplate = cloned.templates[0];
    expect(blocksTemplate?.mode).toBe('blocks');
    if (blocksTemplate?.mode === 'blocks') {
      expect(blocksTemplate.front[0]?.field_id).toBe('new-1');
      expect(blocksTemplate.back[0]?.field_id).toBe('new-2');
    }
    const htmlTemplate = cloned.templates[1];
    expect(htmlTemplate?.mode).toBe('html');
    if (htmlTemplate?.mode === 'html') {
      expect(htmlTemplate.front_html).toBe('{{f:new-1}} {{#f:new-1}}x{{/f:new-1}}');
      expect(htmlTemplate.back_html).toBe('{{^f:new-2}}none{{/f:new-2}} {{f:new-1}}');
    }
    expect(cloned.css).toBe(source.css);
    expect(JSON.stringify(cloned)).not.toContain('"f1"');
    expect(JSON.stringify(cloned)).not.toContain('"t1"');
  });
});

describe('field validation helpers', () => {
  const fields = [field('f1', 'Front'), field('f2', 'Back', false)];

  it('validates empty, duplicate and reserved field names for D10', () => {
    expect(validateFieldName('   ', fields).map((issue) => issue.code)).toEqual([
      'field_name_empty'
    ]);
    expect(validateFieldName(' Front ', fields).map((issue) => issue.code)).toContain(
      'field_name_duplicate'
    );
    expect(validateFieldName('Front', fields, 'f1')).toEqual([]);
    expect(validateFieldName('A {B}', fields).map((issue) => issue.code)).toContain(
      'field_name_invalid_character'
    );
    for (const prefix of ['#', '^', '/', '@']) {
      expect(validateFieldName(`${prefix}Name`, fields).map((issue) => issue.code)).toContain(
        'field_name_invalid_prefix'
      );
    }
    expect(validateFieldName('Reading', fields)).toEqual([]);
  });

  it('lists templates referencing a field for blocks and HTML definitions', () => {
    const definitionWithHtml = definition({
      fields: [field('f1', 'Front'), field('f2', 'Back', false)],
      templates: [
        blocks('t1', 'Blocks', 'f1', 'f2'),
        {
          id: 't2',
          name: 'HTML',
          mode: 'html',
          front_html: '{{#f:f2}}show{{/f:f2}}',
          back_html: '{{f:f1}}'
        }
      ]
    });
    expect(templatesReferencingField(definitionWithHtml, 'f1').map((item) => item.id)).toEqual([
      't1',
      't2'
    ]);
    expect(templatesReferencingField(definitionWithHtml, 'f2').map((item) => item.id)).toEqual([
      't1',
      't2'
    ]);
    expect(
      templatesReferencingField(
        definition({
          fields: [field('f1', 'Front'), field('f2', 'Back'), field('f3', 'Free', false)]
        }),
        'f3'
      )
    ).toEqual([]);
  });
});
