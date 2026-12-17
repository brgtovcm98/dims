/** P05 note editor D11 apply-new-version dialog helpers. Pure summary strings. */
import type { VersionApplyPlan } from '../../core/notetype/index.js';
import type { NoteTypeDefinition } from '../../shared/types.js';

export interface ApplySummaryItem {
  key: 'keep' | 'create' | 'drop';
  label: string;
  count: number;
}

export function buildApplySummary(plan: VersionApplyPlan | null): ApplySummaryItem[] {
  if (!plan) return [];
  return [
    { key: 'keep', label: '유지', count: plan.cards.keep.length },
    { key: 'create', label: '생성', count: plan.cards.create.length + plan.cards.revive.length },
    { key: 'drop', label: '제외', count: plan.cards.drop.length }
  ];
}

export function buildApplyChangeLine(
  plan: VersionApplyPlan | null,
  from: NoteTypeDefinition | null,
  to: NoteTypeDefinition | null
): string {
  if (!plan || !from || !to) return '';
  const fromIds = new Set(from.fields.map((field) => field.id));
  const added = to.fields.filter((field) => !fromIds.has(field.id));
  const parts: string[] = [];
  if (added.length > 0) {
    parts.push(`필드 ${added.map((field) => `‘${field.name}’`).join(', ')}가 추가됩니다.`);
  }
  if (plan.droppedFields.length > 0) {
    parts.push(
      `필드 ${plan.droppedFields.map((field) => `‘${field.name}’`).join(', ')} 값이 제외됩니다.`
    );
  }
  if (parts.length === 0) parts.push('카드 구성과 필드 설정이 새 버전으로 바뀝니다.');
  return parts.join(' ');
}
