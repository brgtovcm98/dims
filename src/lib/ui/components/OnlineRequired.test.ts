// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import OnlineRequired from './OnlineRequired.svelte';
import { app } from '../state/app.svelte.js';

const onlineMocks = vi.hoisted(() => ({
  recheckOnline: vi.fn()
}));

vi.mock('$app/paths', () => ({
  resolve: (path: string) => (path === '/(local)' ? '/' : path)
}));
vi.mock('../online.js', () => ({ recheckOnline: onlineMocks.recheckOnline }));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];
let previousOnline = true;

beforeEach(() => {
  previousOnline = app.online;
  app.online = false;
  onlineMocks.recheckOnline.mockReset();
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  app.online = previousOnline;
});

function mountOnline(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(OnlineRequired, { target }));
  return target;
}

describe('C7 OnlineRequired', () => {
  it('shows the offline-only copy with home and recheck buttons', () => {
    const target = mountOnline();

    expect(target.textContent).toContain('오프라인 · 온라인 전용');
    expect(target.querySelector('h1')?.textContent).toBe('인터넷에 연결되면 사용할 수 있습니다');
    expect(target.textContent).toContain(
      '이 화면은 서버와 통신해야 합니다. 오프라인에서도 홈, 학습, 노트 편집은 평소처럼 이용할 수 있습니다.'
    );
    expect(target.textContent).toContain(
      '오프라인 가능 화면: 홈, 학습, 노트 목록·편집, 설정(일반·학습)'
    );
    expect(target.querySelector('.divider')).not.toBeNull();
    const home = [...target.querySelectorAll('a')].find(
      (item) => item.textContent?.trim() === '홈으로'
    );
    expect(home?.getAttribute('href')).toBe('/');
    const recheck = [...target.querySelectorAll('button')].find(
      (item) => item.textContent?.trim() === '연결 다시 확인'
    );
    expect(recheck).toBeTruthy();
  });

  it('shows the mobile offline strip from actual pending and sync age values', () => {
    const previous = app.status;
    app.status = {
      ...previous,
      pending: 2,
      lastSyncedAt: Date.now() - 12 * 60_000
    };
    try {
      const target = mountOnline();
      expect(target.querySelector('.offline-strip')?.textContent).toContain(
        '오프라인 · 미전송 2건'
      );
      expect(target.querySelector('.offline-strip')?.textContent).toContain('12분 전');
    } finally {
      app.status = previous;
    }
  });

  it('wires the recheck button to recheckOnline, updating the app online flag', async () => {
    const target = mountOnline();
    const recheck = [...target.querySelectorAll('button')].find(
      (item) => item.textContent?.trim() === '연결 다시 확인'
    );
    if (!recheck) throw new Error('recheck button missing');
    recheck.click();
    await tick();

    expect(onlineMocks.recheckOnline).toHaveBeenCalledTimes(1);
    const deps = onlineMocks.recheckOnline.mock.calls[0]?.[0] as {
      setOnline: (value: boolean) => void;
    };
    deps.setOnline(true);
    expect(app.online).toBe(true);
  });
});
