// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import ErrorPage from './+error.svelte';
import { app } from '#lib/ui/state/app.svelte.js';

const mocks = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/missing/path?x=1') }
}));

vi.mock('$app/state', () => ({ page: mocks.page }));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

function mountError(error: { status: number; message?: string }): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(ErrorPage, { target, props: { error } }));
  return target;
}

function buttonLabels(target: HTMLElement): string[] {
  return [...target.querySelectorAll('button')].map((button) => button.textContent?.trim() ?? '');
}

beforeEach(() => {
  app.online = true;
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('P08 error page', () => {
  it('renders the 404 copy, request path and navigation buttons', () => {
    const target = mountError({ status: 404, message: 'Not Found secret details' });

    expect(target.textContent).toContain('404 · Not Found');
    expect(target.querySelector('.chip')?.textContent).toBe('404 · Not Found');
    expect(target.querySelector('h1')?.textContent).toBe('페이지를 찾을 수 없습니다');
    expect(target.textContent).toContain(
      '요청하신 주소가 없거나 이동되었습니다. 주소를 다시 확인하거나 홈으로 돌아가세요.'
    );
    expect(buttonLabels(target)).toEqual(['홈으로', '이전 페이지']);
    expect(target.querySelector('.divider')).not.toBeNull();
    expect(target.querySelector('.path')?.textContent).toBe('경로: /missing/path');
    expect(target.querySelector('.chip')?.classList.contains('neutral')).toBe(true);
    expect(target.querySelector('h1')?.textContent).not.toContain('Not Found');
    expect(target.textContent).not.toContain('Not Found secret details');
    expect(target.textContent).not.toContain('문제가 반복되면');
  });

  it('renders the 500 copy without exposing the original error message', () => {
    const target = mountError({ status: 500, message: 'database exploded' });

    expect(target.querySelector('.chip')?.textContent).toBe('500 · Unexpected Error');
    expect(target.querySelector('.chip')?.classList.contains('danger')).toBe(true);
    expect(target.querySelector('h1')?.textContent).toBe('문제가 생겼습니다');
    expect(target.textContent).toContain(
      '예상치 못한 오류가 발생했습니다. 로컬에 저장된 학습 기록은 안전하게 유지됩니다.'
    );
    expect(buttonLabels(target)).toEqual(['다시 시도', '홈으로']);
    expect(target.querySelector('.divider')).not.toBeNull();
    expect(target.querySelector('.help')?.textContent).toBe(
      '문제가 반복되면 설정 > 기기 · 동기화에서 상태를 확인하세요.'
    );
    expect(target.textContent).not.toContain('database exploded');
    expect(target.querySelector('h1')?.textContent).not.toContain('문제가 발생했습니다');
  });

  it('shows C7 instead of the error card while offline', () => {
    app.online = false;
    const target = mountError({ status: 404 });

    expect(target.textContent).toContain('오프라인 · 온라인 전용');
    expect(target.querySelector('h1')?.textContent).toBe('인터넷에 연결되면 사용할 수 있습니다');
    expect(target.textContent).toContain(
      '이 화면은 서버와 통신해야 합니다. 오프라인에서도 홈, 학습, 노트 편집은 평소처럼 이용할 수 있습니다.'
    );
    const labels = [
      ...[...target.querySelectorAll('a')].map((item) => item.textContent?.trim() ?? ''),
      ...buttonLabels(target)
    ];
    expect(labels).toEqual(['홈으로', '연결 다시 확인']);
  });
});
