import { describe, expect, it } from 'vitest';
import type { NoteTypeDefinition } from '#lib/shared/types.js';
import { computeCards } from '#lib/core/cardgen/compute.js';
import {
  addBlock,
  addBlockTemplate,
  blockTemplateAvailability,
  defaultSampleValues,
  deleteTemplate,
  duplicateTemplate,
  moveBlock,
  moveBlockByStep,
  moveTemplate,
  removeBlock,
  renameTemplate,
  renderTemplatePreview,
  setBlockStyle
} from './block-templates.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function fixture(): NoteTypeDefinition {
  return {
    fields: [
      { id: 'term', name: '용어', kind: 'markdown', required: true },
      { id: 'reading', name: '독음', kind: 'markdown', required: true },
      { id: 'meaning', name: '뜻', kind: 'markdown', required: true },
      { id: 'example', name: '예문', kind: 'markdown', required: false },
      { id: 'translation', name: '해석', kind: 'markdown', required: false },
      { id: 'image', name: '그림', kind: 'image', required: false }
    ],
    sort_field_id: 'term',
    templates: [
      {
        id: 't1',
        name: '용어 → 뜻',
        mode: 'blocks',
        front: [
          { field_id: 'term', style: 'title' },
          { field_id: 'example', style: 'body' }
        ],
        back: [
          { field_id: 'reading', style: 'body' },
          { field_id: 'meaning', style: 'body' },
          { field_id: 'translation', style: 'secondary' }
        ]
      },
      {
        id: 't2',
        name: '뜻 → 용어',
        mode: 'blocks',
        front: [{ field_id: 'meaning', style: 'body' }],
        back: [
          { field_id: 'term', style: 'title' },
          { field_id: 'reading', style: 'body' }
        ]
      },
      {
        id: 't3',
        name: '예문 → 해석',
        mode: 'blocks',
        front: [{ field_id: 'example', style: 'body' }],
        back: [{ field_id: 'translation', style: 'body' }]
      }
    ],
    css: ''
  };
}

describe('template list mutations (D 1절, H P09)', () => {
  it('adds a blocks template with a new UUIDv7 id and valid starter blocks', () => {
    const base = fixture();
    const snapshot = structuredClone(base);
    const first = addBlockTemplate(base, 1_700_000_000_000);
    expect(base).toEqual(snapshot);
    expect(first.definition.templates).toHaveLength(4);
    expect(first.templateId).toMatch(UUID_V7_PATTERN);
    const added = first.definition.templates[3]!;
    expect(added).toEqual({
      id: first.templateId,
      name: '새 방향',
      mode: 'blocks',
      front: [{ field_id: 'term', style: 'body' }],
      back: [{ field_id: 'reading', style: 'body' }]
    });
    expect(first.definition.templates).not.toBe(base.templates);

    const second = addBlockTemplate(first.definition, 1_700_000_000_000);
    expect(second.templateId).toMatch(UUID_V7_PATTERN);
    expect(second.templateId).not.toBe(first.templateId);
    expect(second.templateId > first.templateId).toBe(true);
    expect(second.definition.templates[4]!.name).toBe('새 방향 2');
  });

  it('duplicates a template after its source with deep-cloned blocks', () => {
    const base = fixture();
    const result = duplicateTemplate(base, 't1', 1_700_000_000_000);
    expect(result.definition.templates.map((template) => template.id).slice(0, 3)).toEqual([
      't1',
      result.templateId,
      't2'
    ]);
    expect(result.templateId).toMatch(UUID_V7_PATTERN);
    expect(result.templateId).not.toBe('t1');
    const copy = result.definition.templates[1]!;
    const source = base.templates[0]!;
    expect(copy.name).toBe('용어 → 뜻 복사');
    expect(copy).toEqual({ ...source, id: result.templateId, name: copy.name });
    if (copy.mode !== 'blocks' || source.mode !== 'blocks') throw new Error('expected blocks');
    copy.front[0]!.style = 'secondary';
    expect(source.front[0]!.style).toBe('title');
    expect(copy.front).not.toBe(source.front);

    const again = duplicateTemplate(result.definition, 't1', 1_700_000_000_001);
    expect(again.definition.templates[1]!.name).toBe('용어 → 뜻 복사 2');
  });

  it('duplicates html templates without changing their code', () => {
    const base = fixture();
    base.templates.push({
      id: 'h1',
      name: 'HTML',
      mode: 'html',
      front_html: '{{f:term}}',
      back_html: '{{f:meaning}}'
    });
    const result = duplicateTemplate(base, 'h1', 1_700_000_000_000);
    const copy = result.definition.templates.at(-1)!;
    expect(copy).toEqual({
      id: result.templateId,
      name: 'HTML 복사',
      mode: 'html',
      front_html: '{{f:term}}',
      back_html: '{{f:meaning}}'
    });
  });

  it('deletes a template, returns a neighbour id, refuses the last one, and never reuses ids', () => {
    const base = fixture();
    const removed = deleteTemplate(base, 't2');
    expect(removed.definition.templates.map((template) => template.id)).toEqual(['t1', 't3']);
    expect(removed.templateId).toBe('t3');
    expect(base.templates).toHaveLength(3);

    const lastNeighbour = deleteTemplate(removed.definition, 't3');
    expect(lastNeighbour.templateId).toBe('t1');

    const only = { ...base, templates: [base.templates[0]!] };
    expect(() => deleteTemplate(only, 't1')).toThrow('at least one template is required');

    const deletedId = base.templates[1]!.id;
    const afterDelete = deleteTemplate(base, deletedId).definition;
    const added = addBlockTemplate(afterDelete, 1_700_000_000_000);
    expect(added.templateId).not.toBe(deletedId);
    expect(added.definition.templates.some((template) => template.id === deletedId)).toBe(false);
  });

  it('moves templates up/down immutably and ignores out-of-range moves', () => {
    const base = fixture();
    const down = moveTemplate(base, 't1', 1);
    expect(down.definition.templates.map((template) => template.id)).toEqual(['t2', 't1', 't3']);
    expect(down.templateId).toBe('t1');
    expect(base.templates.map((template) => template.id)).toEqual(['t1', 't2', 't3']);

    const up = moveTemplate(down.definition, 't1', -1);
    expect(up.definition.templates.map((template) => template.id)).toEqual(['t1', 't2', 't3']);

    const noop = moveTemplate(base, 't1', -1);
    expect(noop.definition).toBe(base);
    expect(noop.templateId).toBe('t1');
  });

  it('renames a template immutably', () => {
    const base = fixture();
    const renamed = renameTemplate(base, 't2', '뜻 → 용어 (새)');
    expect(renamed.templateId).toBe('t2');
    expect(renamed.definition.templates[1]!.name).toBe('뜻 → 용어 (새)');
    expect(base.templates[1]!.name).toBe('뜻 → 용어');
  });
});

describe('block placement and style mutations (D 1절)', () => {
  it('adds, removes and styles blocks immutably with duplicate/missing guards', () => {
    const base = fixture();
    const snapshot = structuredClone(base);
    const added = addBlock(base, 't1', 'front', 'meaning', { style: 'secondary', index: 1 });
    expect(base).toEqual(snapshot);
    if (added.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(added.templates[0]!.front).toEqual([
      { field_id: 'term', style: 'title' },
      { field_id: 'meaning', style: 'secondary' },
      { field_id: 'example', style: 'body' }
    ]);
    expect(() => addBlock(base, 't1', 'front', 'term')).toThrow('already on the front face');
    expect(() => addBlock(base, 't1', 'front', 'missing')).toThrow('Unknown field');
    expect(() => addBlock(base, 'missing-template', 'front', 'term')).toThrow('Unknown template');

    const removed = removeBlock(added, 't1', 'front', 'meaning');
    if (removed.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(removed.templates[0]!.front.map((block) => block.field_id)).toEqual(['term', 'example']);
    expect(removeBlock(removed, 't1', 'front', 'absent').templates[0]).toBe(removed.templates[0]);

    const styled = setBlockStyle(base, 't1', 'front', 'example', 'secondary');
    if (styled.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(styled.templates[0]!.front[1]).toEqual({ field_id: 'example', style: 'secondary' });
    expect(base.templates[0]!.mode === 'blocks' && base.templates[0]!.front[1]!.style).toBe('body');
    expect(() => setBlockStyle(base, 't1', 'front', 'term', 'huge' as never)).toThrow(
      'Unknown block style'
    );
    expect(() => setBlockStyle(base, 't1', 'front', 'missing', 'body')).toThrow('not on');
  });

  it('reorders blocks within a face and moves blocks across faces', () => {
    const base = fixture();
    const reordered = moveBlock(base, 't1', 'front', 'term', 'front', 1);
    if (reordered.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(reordered.templates[0]!.front).toEqual([
      { field_id: 'example', style: 'body' },
      { field_id: 'term', style: 'title' }
    ]);
    if (base.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(base.templates[0]!.front.map((block) => block.field_id)).toEqual(['term', 'example']);

    const moved = moveBlock(base, 't1', 'front', 'example', 'back', 1);
    if (moved.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(moved.templates[0]!.front.map((block) => block.field_id)).toEqual(['term']);
    expect(moved.templates[0]!.back.map((block) => block.field_id)).toEqual([
      'reading',
      'example',
      'meaning',
      'translation'
    ]);

    const bothFaces: NoteTypeDefinition = {
      ...base,
      templates: [
        {
          id: 't1',
          name: 'both',
          mode: 'blocks',
          front: [
            { field_id: 'term', style: 'body' },
            { field_id: 'example', style: 'body' }
          ],
          back: [{ field_id: 'example', style: 'body' }]
        }
      ]
    };
    expect(() => moveBlock(bothFaces, 't1', 'front', 'example', 'back', 0)).toThrow(
      'already on the back face'
    );

    const stepped = moveBlockByStep(base, 't1', 'front', 'term', 1);
    if (stepped.templates[0]!.mode !== 'blocks') throw new Error('expected blocks');
    expect(stepped.templates[0]!.front.map((block) => block.field_id)).toEqual(['example', 'term']);
    expect(moveBlockByStep(base, 't1', 'front', 'term', -1)).toBe(base);
  });

  it('rejects block mutations on html templates', () => {
    const base = fixture();
    base.templates.push({
      id: 'h1',
      name: 'HTML',
      mode: 'html',
      front_html: '',
      back_html: ''
    });
    expect(() => addBlock(base, 'h1', 'front', 'term')).toThrow('not a blocks template');
  });
});

describe('preview samples and card generation condition (H 9절 13)', () => {
  it('builds default sample values and renders block styles', () => {
    const base = fixture();
    const samples = defaultSampleValues(base);
    expect(samples.term).toBe('용어 예시');
    expect(samples.image).toBe('');

    const preview = renderTemplatePreview(base, 't1', {
      term: '**A**',
      example: 'Example',
      reading: 'a',
      meaning: 'b',
      translation: 'translation'
    });
    expect(preview.mode).toBe('blocks');
    expect(preview.front).toContain('block-title');
    expect(preview.front).toContain('<strong>A</strong>');
    expect(preview.back).toContain('block-secondary');
    expect(preview.back).toContain('translation');

    const withoutTranslation = renderTemplatePreview(base, 't1', {
      term: 'A',
      example: 'Example',
      reading: 'a',
      meaning: 'b',
      translation: ''
    });
    expect(withoutTranslation.back).not.toContain('block-secondary');
  });

  it('drops only the direction with an empty optional face (H 9절 13)', async () => {
    const base = fixture();
    const values = {
      term: '用語',
      reading: 'ようご',
      meaning: '뜻',
      example: '예문입니다',
      translation: ''
    };
    const version = { id: 'v1', typeId: 'custom-test', definition: base };
    const cards = await computeCards(
      { id: 'note-test', notetype: 'custom-test', fields: values },
      version
    );
    const generatedIds = cards.map((card) => card.templateId);
    expect(generatedIds).toEqual(['t1', 't2']);

    expect(blockTemplateAvailability(base, 't1', values)).toEqual({
      requiredMissing: [],
      frontFilled: true,
      backFilled: true,
      generatesCard: true
    });
    expect(blockTemplateAvailability(base, 't3', values)).toEqual({
      requiredMissing: [],
      frontFilled: true,
      backFilled: false,
      generatesCard: false
    });

    for (const template of base.templates) {
      expect(blockTemplateAvailability(base, template.id, values).generatesCard).toBe(
        generatedIds.includes(template.id)
      );
    }
  });

  it('matches cardgen when a required field is empty', async () => {
    const base = fixture();
    const values = {
      term: '用語',
      reading: ' ',
      meaning: '뜻',
      example: '예문',
      translation: '해석'
    };
    const version = { id: 'v1', typeId: 'custom-test', definition: base };
    const cards = await computeCards(
      { id: 'note-required', notetype: 'custom-test', fields: values },
      version
    );
    expect(cards).toEqual([]);
    for (const template of base.templates) {
      const availability = blockTemplateAvailability(base, template.id, values);
      expect(availability.requiredMissing).toEqual(['reading']);
      expect(availability.generatesCard).toBe(false);
    }
  });
});
