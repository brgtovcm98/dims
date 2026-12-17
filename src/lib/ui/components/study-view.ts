/** Pure study screen view helpers (H P03, J 8절). */
import { formatInterval } from '../format.js';
import type { RatingInterval } from '../types.js';

export interface StudyTypedDiff {
  bad: number;
  missed: number;
}

export function studyRemainingTotal(remaining: {
  new: number;
  learning: number;
  review: number;
}): number {
  return remaining.new + remaining.learning + remaining.review;
}

export function isTypedStudyAnswerCorrect(input: {
  typed: string;
  answer: string;
  diff: StudyTypedDiff | null;
}): boolean {
  if (!input.diff) return false;
  return (
    input.typed.trim() === input.answer.trim() && input.diff.bad === 0 && input.diff.missed === 0
  );
}

// Cloze cards render the hidden token as a literal `[...]` text; wrap it in
// the sanitizer-allowed `.cloze` span only so card-base can draw the blank box.
// CardView still sanitizes this string before it reaches the document.
export function clozeFrontText(html: string, isCloze: boolean): string {
  if (!isCloze) return html;
  return html.replace(/\[\.\.\.\]/g, '<span class="cloze">[···]</span>');
}

export function studyIntervalLabel(intervals: readonly RatingInterval[] | undefined): string {
  return (
    intervals?.map((item) => `${item.rating}:${formatInterval(item.intervalMs)}`).join(' ') ?? ''
  );
}

export function studyCompletionTitle(futureDueAt: number | null | undefined): string {
  return futureDueAt ? '지금 복습할 카드를 모두 마쳤습니다' : '오늘 학습 끝';
}

export function studyCompletionBody(input: {
  futureDueAt: number | null;
  futureCount: number;
  deckName: string;
  now: number;
}): string {
  if (input.futureDueAt) {
    return `${formatInterval(input.futureDueAt - input.now)} 뒤에 카드 ${input.futureCount}장을 다시 학습할 수 있습니다.`;
  }
  return input.deckName
    ? `${input.deckName} 덱의 오늘 학습을 마쳤습니다.`
    : '예정된 카드가 없습니다.';
}
