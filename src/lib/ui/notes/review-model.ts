/**
 * P04 AI review tab model (H P04, E 2·3절, J 8절).
 *
 * Pure helpers over the local IndexedDB copy: classify `draft` and
 * `pending_delete` notes, derive row metadata and decide which API action a
 * given row/decision maps to. The panel keeps only view state.
 */
import type { CardRow, DeckRow, NoteRow, NoteTagRow, NoteTypeRow } from '../../client/db/tables.js';
import { deckLabel, noteSubtitle } from './model.js';

export type ReviewKind = 'draft' | 'pending_delete';
export type ReviewDecision = 'approve' | 'reject';
export type ReviewAction = 'approve' | 'reject' | 'confirm-delete' | 'cancel-delete';

export interface ReviewItem {
  id: string;
  sortText: string;
  subtitle: string;
  notetype: string;
  notetypeName: string;
  versionId: string;
  deckId: string;
  deckLabel: string;
  fields: Record<string, string>;
  tags: string[];
  status: ReviewKind;
  source: string;
  sourceLabel: string;
  createdAt: number;
  cardCount: number;
}

export interface ReviewGroups {
  drafts: ReviewItem[];
  pendingDeletes: ReviewItem[];
  total: number;
  draftCount: number;
  pendingDeleteCount: number;
}

export const REVIEW_OFFLINE_MESSAGE = '인터넷에 연결되면 처리할 수 있습니다';

export function reviewSourceLabel(source: string): string {
  if (source === 'mcp') return 'MCP';
  if (source === 'import') return '임포트';
  return '직접';
}

export function isReviewStatus(status: string): status is ReviewKind {
  return status === 'draft' || status === 'pending_delete';
}

export function buildReviewItems(input: {
  notes: readonly NoteRow[];
  cards: readonly CardRow[];
  tags?: readonly NoteTagRow[];
  decks: readonly DeckRow[];
  types: readonly NoteTypeRow[];
}): ReviewItem[] {
  const deckById = new Map(input.decks.map((row) => [row.id, row]));
  const typeNameById = new Map(input.types.map((row) => [row.id, row.name]));
  const cardsByNote = new Map<string, number>();
  for (const row of input.cards) {
    if (row.deleted_at !== null) continue;
    cardsByNote.set(row.note_id, (cardsByNote.get(row.note_id) ?? 0) + 1);
  }
  const tagsByNote = new Map<string, string[]>();
  for (const row of input.tags ?? []) {
    if (row.deleted_at !== null) continue;
    const list = tagsByNote.get(row.note_id) ?? [];
    list.push(row.tag);
    tagsByNote.set(row.note_id, list);
  }

  return input.notes
    .filter((row) => row.deleted_at === null && isReviewStatus(row.status))
    .map((row) => ({
      id: row.id,
      sortText: row.sort_text,
      subtitle: noteSubtitle(row.fields, row.sort_text),
      notetype: row.notetype,
      notetypeName: typeNameById.get(row.notetype) ?? row.notetype,
      versionId: row.version_id,
      deckId: row.deck_id,
      deckLabel: deckLabel(deckById.get(row.deck_id)),
      fields: row.fields ?? {},
      tags: (tagsByNote.get(row.id) ?? []).sort(),
      status: row.status as ReviewKind,
      source: row.source,
      sourceLabel: reviewSourceLabel(row.source),
      createdAt: row.created_at,
      cardCount: cardsByNote.get(row.id) ?? 0
    }))
    .sort((left, right) =>
      left.createdAt === right.createdAt
        ? right.id.localeCompare(left.id)
        : right.createdAt - left.createdAt
    );
}

export function groupReviewItems(items: readonly ReviewItem[]): ReviewGroups {
  const drafts = items.filter((item) => item.status === 'draft');
  const pendingDeletes = items.filter((item) => item.status === 'pending_delete');
  return {
    drafts,
    pendingDeletes,
    total: drafts.length + pendingDeletes.length,
    draftCount: drafts.length,
    pendingDeleteCount: pendingDeletes.length
  };
}

/** Maps a per-kind decision to the E 2절 review endpoint action. */
export function reviewActionFor(kind: ReviewKind, decision: ReviewDecision): ReviewAction {
  if (kind === 'draft') return decision === 'approve' ? 'approve' : 'reject';
  return decision === 'approve' ? 'confirm-delete' : 'cancel-delete';
}

export function canRunReviewAction(input: {
  online: boolean;
  busy: boolean;
  count: number;
}): boolean {
  return input.online && !input.busy && input.count > 0;
}

export function reviewActionToast(items: readonly ReviewItem[], decision: ReviewDecision): string {
  if (items.length > 1 || new Set(items.map((item) => item.status)).size > 1) {
    return `선택한 노트 ${items.length}개를 처리했습니다.`;
  }
  const item = items[0];
  if (!item) return '처리했습니다.';
  if (item.status === 'draft') {
    return decision === 'approve' ? '초안을 추가 승인했습니다.' : '초안을 삭제했습니다.';
  }
  return decision === 'approve' ? '삭제를 확정했습니다.' : '삭제를 취소했습니다.';
}

export function reviewDeleteConfirmCopy(items: readonly ReviewItem[]): {
  title: string;
  message: string;
} {
  const pendingCount = items.filter((item) => item.status === 'pending_delete').length;
  const draftCount = items.length - pendingCount;
  if (items.length === 1) {
    return {
      title: '삭제를 확정할까요?',
      message:
        '삭제를 확정하면 이 노트와 연결된 카드·태그가 삭제되며 복구할 수 없습니다. AI 삭제 제안을 최종 확인하는 단계입니다.'
    };
  }
  const parts = [
    pendingCount > 0 ? `삭제 확정 ${pendingCount}개` : null,
    draftCount > 0 ? `추가 승인 ${draftCount}개` : null
  ].filter((part): part is string => part !== null);
  return {
    title: '선택한 노트를 처리할까요?',
    message: `${parts.join(' · ')}를 처리합니다. 삭제 확정은 노트와 카드·태그를 삭제하며 복구할 수 없습니다.`
  };
}
