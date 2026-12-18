import { describe, expect, it } from 'vitest';
import type { CardRow, DeckRow, NoteRow, NoteTypeRow } from '../../client/db/tables.js';
import {
  buildReviewItems,
  canRunReviewAction,
  groupReviewItems,
  isReviewStatus,
  reviewActionFor,
  reviewActionToast,
  reviewDeleteConfirmCopy,
  reviewSourceLabel,
  REVIEW_OFFLINE_MESSAGE
} from './review-model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

function note(overrides: Partial<NoteRow> & { id: string }): NoteRow {
  return {
    deck_id: 'deck-1',
    notetype: 'basic',
    version_id: 'basic@1',
    fields: { front: 'apple', back: '사과' },
    sort_text: 'apple',
    checksum: 1,
    status: 'active',
    source: 'mcp',
    source_ref: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0,
    ...overrides
  };
}

function card(overrides: Partial<CardRow> & { id: string; note_id: string }): CardRow {
  return {
    template_id: null,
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
    server_seq: 0,
    ...overrides
  };
}

const decks: DeckRow[] = [
  {
    id: 'deck-1',
    group_name: 'JLPT',
    name: 'Vocabulary',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  }
];

const types: NoteTypeRow[] = [
  {
    id: 'basic',
    name: '기본',
    current_version_id: 'basic@1',
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  }
];

describe('review classification and metadata', () => {
  it('splits draft and pending_delete into two sections and ignores active/deleted notes', () => {
    const items = buildReviewItems({
      notes: [
        note({ id: 'draft-1', status: 'draft', created_at: NOW + 10, source: 'mcp' }),
        note({ id: 'pending-1', status: 'pending_delete', created_at: NOW + 20, source: 'mcp' }),
        note({ id: 'draft-deleted', status: 'draft', deleted_at: 123 }),
        note({ id: 'active-1', status: 'active' })
      ],
      cards: [
        card({ id: 'c1', note_id: 'draft-1' }),
        card({ id: 'c2', note_id: 'draft-1' }),
        card({ id: 'c3', note_id: 'pending-1' }),
        card({ id: 'c-deleted', note_id: 'draft-1', deleted_at: 5 })
      ],
      tags: [],
      decks,
      types
    });

    expect(items.map((item) => item.id)).toEqual(['pending-1', 'draft-1']);
    const groups = groupReviewItems(items);
    expect(groups.draftCount).toBe(1);
    expect(groups.pendingDeleteCount).toBe(1);
    expect(groups.total).toBe(2);
    expect(groups.drafts[0]).toMatchObject({
      id: 'draft-1',
      subtitle: '사과',
      notetypeName: '기본',
      deckLabel: 'JLPT / Vocabulary',
      sourceLabel: 'MCP',
      cardCount: 2,
      status: 'draft',
      createdAt: NOW + 10
    });
    expect(groups.pendingDeletes[0]?.cardCount).toBe(1);
  });

  it('labels sources and review status helpers', () => {
    expect(reviewSourceLabel('mcp')).toBe('MCP');
    expect(reviewSourceLabel('import')).toBe('임포트');
    expect(reviewSourceLabel('ui')).toBe('직접');
    expect(isReviewStatus('draft')).toBe(true);
    expect(isReviewStatus('pending_delete')).toBe(true);
    expect(isReviewStatus('active')).toBe(false);
  });
});

describe('review action mapping and button state', () => {
  it('maps each kind and decision to the E 2절 action name', () => {
    expect(reviewActionFor('draft', 'approve')).toBe('approve');
    expect(reviewActionFor('draft', 'reject')).toBe('reject');
    expect(reviewActionFor('pending_delete', 'approve')).toBe('confirm-delete');
    expect(reviewActionFor('pending_delete', 'reject')).toBe('cancel-delete');
  });

  it('disables actions when offline, busy or nothing selected', () => {
    expect(canRunReviewAction({ online: true, busy: false, count: 1 })).toBe(true);
    expect(canRunReviewAction({ online: false, busy: false, count: 1 })).toBe(false);
    expect(canRunReviewAction({ online: true, busy: true, count: 1 })).toBe(false);
    expect(canRunReviewAction({ online: true, busy: false, count: 0 })).toBe(false);
    expect(REVIEW_OFFLINE_MESSAGE).toBe('인터넷에 연결되면 처리할 수 있습니다');
  });

  it('builds Korean toasts and delete confirmation copy', () => {
    const draft = {
      id: 'd1',
      sortText: 'apple',
      subtitle: '사과',
      notetype: 'basic',
      notetypeName: '기본',
      versionId: 'basic@1',
      deckId: 'deck-1',
      deckLabel: 'JLPT / Vocabulary',
      fields: {},
      tags: [],
      status: 'draft' as const,
      source: 'mcp',
      sourceLabel: 'MCP',
      createdAt: NOW,
      cardCount: 1
    };
    const pending = { ...draft, id: 'p1', status: 'pending_delete' as const };
    expect(reviewActionToast([draft], 'approve')).toBe('초안을 추가 승인했습니다.');
    expect(reviewActionToast([draft], 'reject')).toBe('초안을 삭제했습니다.');
    expect(reviewActionToast([pending], 'approve')).toBe('삭제를 확정했습니다.');
    expect(reviewActionToast([pending], 'reject')).toBe('삭제를 취소했습니다.');
    expect(reviewActionToast([draft, pending], 'approve')).toBe('선택한 노트 2개를 처리했습니다.');
    expect(reviewDeleteConfirmCopy([pending]).title).toBe('삭제를 확정할까요?');
    expect(reviewDeleteConfirmCopy([pending]).message).toContain('복구할 수 없습니다');
    const bulk = reviewDeleteConfirmCopy([draft, pending]);
    expect(bulk.message).toContain('삭제 확정 1개');
    expect(bulk.message).toContain('추가 승인 1개');
  });
});
