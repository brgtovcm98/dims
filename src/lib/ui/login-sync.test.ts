import { describe, expect, it } from 'vitest';
import { INITIAL_SYNC_HINT, INITIAL_SYNC_TITLE, initialSyncCountLabel } from './login-sync.js';

describe('P01 initial sync copy', () => {
  it('shows only the rows received so far with the exact Figma copy', () => {
    expect(INITIAL_SYNC_TITLE).toBe('로컬 사본을 준비하는 중…');
    expect(INITIAL_SYNC_HINT).toBe('완료되면 오프라인에서도 학습할 수 있습니다.');
    expect(initialSyncCountLabel(0, 0)).toBe('노트 0건 · 미디어 0개 동기화 중');
    expect(initialSyncCountLabel(128, 14)).toBe('노트 128건 · 미디어 14개 동기화 중');
  });

  it('clamps invalid or negative counts instead of inventing values', () => {
    expect(initialSyncCountLabel(-5, Number.NaN)).toBe('노트 0건 · 미디어 0개 동기화 중');
    expect(initialSyncCountLabel(Number.POSITIVE_INFINITY, 2.9)).toBe(
      '노트 0건 · 미디어 2개 동기화 중'
    );
  });
});
