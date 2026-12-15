// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mount, unmount } from 'svelte';
import StudyCompletion from './StudyCompletion.svelte';

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

interface CompletionProps {
  title: string;
  body: string;
  stats: { reviewed: number; studyMs: number; again: number };
  newPerDay: number;
  reviewsPerDay: number;
  showLimit?: boolean;
  limitMessage?: string;
  onhome: () => void;
}

function render(props: Partial<CompletionProps> = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(StudyCompletion, {
      target,
      props: {
        title: '오늘 학습 끝',
        body: '네트워크 기초 덱의 오늘 학습을 마쳤습니다.',
        stats: { reviewed: 8, studyMs: 3 * 60_000 + 20_000, again: 0 },
        newPerDay: 20,
        reviewsPerDay: 200,
        onhome: () => undefined,
        ...props
      } as CompletionProps
    })
  );
  return target;
}

describe('StudyCompletion', () => {
  it('shows the three today stats and the actual daily limit chip', () => {
    const target = render({ newPerDay: 37, reviewsPerDay: 210 });
    expect(target.querySelector('h1')?.textContent).toBe('오늘 학습 끝');
    expect(target.textContent).toContain('네트워크 기초 덱의 오늘 학습을 마쳤습니다.');
    const cells = [...target.querySelectorAll('.completion-stats > div')].map((cell) =>
      cell.textContent?.replace(/\s+/g, ' ').trim()
    );
    expect(cells).toEqual(['학습한 카드 8장', '학습 시간 3분 20초', '다시 0장']);
    expect(target.querySelector('.limit-chip')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '오늘 일일 한도 · 신규 37장 / 복습 210장 범위 내 완료'
    );
    expect(target.textContent).toContain('홈으로');
  });

  it('keeps the same card shape for the waiting state without the limit chip', () => {
    const target = render({
      title: '지금 복습할 카드를 모두 마쳤습니다',
      body: '10분 뒤에 카드 1장을 다시 학습할 수 있습니다.',
      stats: { reviewed: 8, studyMs: 3 * 60_000 + 20_000, again: 1 },
      showLimit: false
    });
    expect(target.querySelector('h1')?.textContent).toBe('지금 복습할 카드를 모두 마쳤습니다');
    expect(target.querySelector('.done-icon')).not.toBeNull();
    expect(target.querySelector('.limit-chip')).toBeNull();
    expect(target.textContent).toContain('다시 1장');
  });
});
