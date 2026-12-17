import { describe, expect, it } from 'vitest';
import { Rating } from 'ts-fsrs';
import {
  clozeFrontText,
  isTypedStudyAnswerCorrect,
  studyCompletionBody,
  studyCompletionTitle,
  studyIntervalLabel,
  studyRemainingTotal
} from './study-view.js';

const NOW = 1_700_000_000_000;

describe('study view helpers (H P03)', () => {
  it('sums remaining counts', () => {
    expect(studyRemainingTotal({ new: 2, learning: 1, review: 4 })).toBe(7);
    expect(studyRemainingTotal({ new: 0, learning: 0, review: 0 })).toBe(0);
  });

  it('judges typed answers only when trimmed text matches and diff has no mistakes', () => {
    const diff = { bad: 0, missed: 0 };
    expect(isTypedStudyAnswerCorrect({ typed: ' apple ', answer: 'apple', diff })).toBe(true);
    expect(isTypedStudyAnswerCorrect({ typed: 'apple', answer: 'apple', diff: null })).toBe(false);
    expect(
      isTypedStudyAnswerCorrect({ typed: 'apple', answer: 'apple', diff: { bad: 1, missed: 0 } })
    ).toBe(false);
    expect(
      isTypedStudyAnswerCorrect({ typed: 'apple', answer: 'apple', diff: { bad: 0, missed: 1 } })
    ).toBe(false);
    expect(isTypedStudyAnswerCorrect({ typed: 'aple', answer: 'apple', diff })).toBe(false);
  });

  it('wraps cloze blanks only for cloze cards', () => {
    expect(clozeFrontText('a [...] b', true)).toBe('a <span class="cloze">[···]</span> b');
    expect(clozeFrontText('a [...] b [...]', true)).toBe(
      'a <span class="cloze">[···]</span> b <span class="cloze">[···]</span>'
    );
    expect(clozeFrontText('a [...] b', false)).toBe('a [...] b');
  });

  it('formats rating intervals with rating numbers and interval labels', () => {
    expect(
      studyIntervalLabel([
        { rating: Rating.Again, intervalMs: 60_000 },
        { rating: Rating.Good, intervalMs: 6 * 86_400_000 }
      ])
    ).toBe('1:1분 3:6일');
    expect(studyIntervalLabel([])).toBe('');
    expect(studyIntervalLabel(undefined)).toBe('');
  });

  it('builds completion title and body for scheduled and finished days', () => {
    expect(studyCompletionTitle(null)).toBe('오늘 학습 끝');
    expect(studyCompletionTitle(NOW + 60_000)).toBe('지금 복습할 카드를 모두 마쳤습니다');
    expect(
      studyCompletionBody({
        futureDueAt: NOW + 30 * 60_000,
        futureCount: 2,
        deckName: '영어',
        now: NOW
      })
    ).toBe('30분 뒤에 카드 2장을 다시 학습할 수 있습니다.');
    expect(
      studyCompletionBody({
        futureDueAt: null,
        futureCount: 0,
        deckName: '영어',
        now: NOW
      })
    ).toBe('영어 덱의 오늘 학습을 마쳤습니다.');
    expect(studyCompletionBody({ futureDueAt: null, futureCount: 0, deckName: '', now: NOW })).toBe(
      '예정된 카드가 없습니다.'
    );
  });
});
