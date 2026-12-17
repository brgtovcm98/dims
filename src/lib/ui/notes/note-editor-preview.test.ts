import { describe, expect, it } from 'vitest';
import type { CardRow } from '../../client/db/tables.js';
import type { NoteTypeDefinition } from '../../shared/types.js';
import {
  buildPreviewCards,
  cardDirection,
  cardLabel,
  cardSummary,
  cardSummaryDot
} from './note-editor-preview.js';

const definition: NoteTypeDefinition = {
  fields: [
    { id: 'front', name: '앞면', kind: 'markdown', required: true },
    { id: 'back', name: '뒷면', kind: 'markdown', required: true }
  ],
  sort_field_id: 'front',
  templates: [
    {
      id: 't1',
      name: '질문 → 답',
      mode: 'blocks',
      front: [{ field_id: 'front', style: 'body' }],
      back: [{ field_id: 'back', style: 'body' }]
    }
  ],
  css: '.card { color: red; }'
};

function card(overrides: Partial<CardRow> = {}): CardRow {
  return {
    id: 'card-1',
    note_id: 'note-1',
    template_id: null,
    card_ord: 0,
    deck_id: 'deck-1',
    state: 0,
    due_at: 1_700_000_000_000,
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
    created_at: 1_700_000_000_000,
    updated_at: 1_700_000_000_000,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...overrides
  };
}

describe('note editor preview helpers', () => {
  it('labels built-in, custom template and fallback cards', () => {
    expect(cardLabel({ cardOrd: 0, templateId: null }, 'reversed', definition)).toBe('앞 → 뒤');
    expect(cardLabel({ cardOrd: 1, templateId: null }, 'reversed', definition)).toBe('뒤 → 앞');
    expect(cardLabel({ cardOrd: 2, templateId: null }, 'cloze', definition)).toBe('빈칸 2');
    expect(cardLabel({ cardOrd: 0, templateId: null }, 'type', definition)).toBe('입력형');
    expect(cardLabel({ cardOrd: 0, templateId: 't1' }, 'custom', definition)).toBe('질문 → 답');
    expect(cardLabel({ cardOrd: 0, templateId: 'missing' }, 'custom', definition)).toBe('missing');
    expect(cardLabel({ cardOrd: 0, templateId: null }, 'custom', definition)).toBe('카드 1');

    expect(cardDirection({ cardOrd: 0, templateId: null }, 'reversed', definition)).toBe(
      '앞면 → 뒷면'
    );
    expect(cardDirection({ cardOrd: 1, templateId: null }, 'reversed', definition)).toBe(
      '뒷면 → 앞면'
    );
    expect(cardDirection({ cardOrd: 1, templateId: null }, 'cloze', definition)).toBe('빈칸 c1');
    expect(cardDirection({ cardOrd: 0, templateId: null }, 'basic', definition)).toBe(
      '앞면 → 뒷면'
    );
    expect(cardDirection({ cardOrd: 0, templateId: null }, 'type', definition)).toBe('앞면 → 뒷면');
    expect(cardDirection({ cardOrd: 0, templateId: 't1' }, 'custom', definition)).toBe('질문 → 답');
    expect(cardDirection({ cardOrd: 1, templateId: null }, 'custom', definition)).toBe('카드 2');
  });

  it('renders built-in preview cards without custom CSS and custom cards with CSS', () => {
    const builtin = buildPreviewCards({
      computed: [{ id: 'card-1', templateId: null, cardOrd: 0 }],
      typeId: 'basic',
      definition,
      fields: { front: 'apple', back: '사과' },
      deckLabel: 'Group / Deck',
      tags: ['fruit']
    });
    expect(builtin).toHaveLength(1);
    expect(builtin[0]).toMatchObject({
      key: 'card-1',
      label: '카드 1',
      direction: '앞면 → 뒷면',
      mode: 'blocks',
      css: ''
    });
    expect(builtin[0]!.front).toContain('apple');

    const custom = buildPreviewCards({
      computed: [{ id: 'card-2', templateId: 't1', cardOrd: 0 }],
      typeId: 'custom',
      definition,
      fields: { front: 'term', back: 'meaning' },
      deckLabel: 'Deck',
      tags: []
    });
    expect(custom[0]).toMatchObject({
      key: 'card-2',
      label: '질문 → 답',
      direction: '질문 → 답',
      css: '.card { color: red; }'
    });
  });

  it('summarizes card due state and dot state', () => {
    expect(cardSummary([], 'UTC', 1_700_000_000_000)).toBe('예정 없음');
    expect(cardSummary([card({ due_at: Number.NaN })], 'UTC', 1_700_000_000_000)).toBe('예정 없음');
    expect(cardSummary([card({ due_at: 1_700_000_000_000 })], 'UTC', 1_700_000_000_000)).toBe(
      '오늘 복습 예정'
    );
    expect(
      cardSummary(
        [card({ due_at: Date.parse('2026-01-10T00:00:00.000Z') })],
        'UTC',
        Date.parse('2026-01-09T00:00:00.000Z')
      )
    ).toContain('다음 복습');

    expect(cardSummaryDot([])).toBe('none');
    expect(cardSummaryDot([card({ state: 0 })])).toBe('new');
    expect(cardSummaryDot([card({ state: 2 })])).toBe('review');
    expect(cardSummaryDot([card({ state: 3 })])).toBe('learning');
  });
});
