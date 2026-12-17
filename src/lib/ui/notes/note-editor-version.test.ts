import { describe, expect, it } from 'vitest';
import type { VersionApplyPlan } from '../../core/notetype/index.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import { buildApplyChangeLine, buildApplySummary } from './note-editor-version.js';

function definition(fields: Array<{ id: string; name: string }>): NoteTypeDefinition {
  return {
    fields: fields.map((field) => ({ ...field, kind: 'markdown', required: false })),
    sort_field_id: fields[0]?.id ?? '',
    templates: [],
    css: ''
  };
}

const plan: VersionApplyPlan = {
  fields: {},
  missingRequired: [],
  droppedFields: [{ fieldId: 'legacy', name: '옛 필드', value: 'old' }],
  cards: {
    create: ['c1', 'c2'],
    revive: ['c3'],
    keep: ['c4'],
    drop: ['c5', 'c6']
  },
  computedCards: []
};

describe('note editor version helpers', () => {
  it('returns an empty summary when there is no plan', () => {
    expect(buildApplySummary(null)).toEqual([]);
    expect(buildApplyChangeLine(null, null, null)).toBe('');
  });

  it('builds keep/create/drop counts including revived cards', () => {
    expect(buildApplySummary(plan)).toEqual([
      { key: 'keep', label: '유지', count: 1 },
      { key: 'create', label: '생성', count: 3 },
      { key: 'drop', label: '제외', count: 2 }
    ]);
  });

  it('describes added fields and dropped field values', () => {
    const from = definition([
      { id: 'a', name: '앞' },
      { id: 'legacy', name: '옛 필드' }
    ]);
    const to = definition([
      { id: 'a', name: '앞' },
      { id: 'b', name: '뒤' }
    ]);
    expect(buildApplyChangeLine(plan, from, to)).toBe(
      '필드 ‘뒤’가 추가됩니다. 필드 ‘옛 필드’ 값이 제외됩니다.'
    );
  });

  it('falls back to the generic change line without field additions or drops', () => {
    const same = definition([{ id: 'a', name: '앞' }]);
    const noDrops: VersionApplyPlan = { ...plan, droppedFields: [] };
    expect(buildApplyChangeLine(noDrops, same, same)).toBe(
      '카드 구성과 필드 설정이 새 버전으로 바뀝니다.'
    );
  });
});
