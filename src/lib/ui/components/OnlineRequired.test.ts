// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import OnlineRequired from './OnlineRequired.svelte';

vi.mock('$app/paths', () => ({
  resolve: (path: string) => (path === '/(local)' ? '/' : path)
}));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('C7 OnlineRequired', () => {
  it('shows the offline-only copy with home and recheck buttons', () => {
    const target = document.createElement('div');
    document.body.append(target);
    targets.push(target);
    instances.push(mount(OnlineRequired, { target }));

    expect(target.textContent).toContain('오프라인 · 온라인 전용');
    expect(target.querySelector('h1')?.textContent).toBe('인터넷에 연결되면 사용할 수 있습니다');
    expect(target.textContent).toContain(
      '이 화면은 서버와 통신해야 합니다. 오프라인에서도 홈, 학습, 노트 편집은 평소처럼 이용할 수 있습니다.'
    );
    const home = [...target.querySelectorAll('a')].find(
      (item) => item.textContent?.trim() === '홈으로'
    );
    expect(home?.getAttribute('href')).toBe('/');
    const recheck = [...target.querySelectorAll('button')].find(
      (item) => item.textContent?.trim() === '연결 다시 확인'
    );
    expect(recheck).toBeTruthy();
  });
});
