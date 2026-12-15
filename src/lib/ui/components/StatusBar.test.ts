// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import StatusBar from './StatusBar.svelte';
import { app } from '../state/app.svelte.js';

const mocks = vi.hoisted(() => ({
  goto: vi.fn(async (_url: string) => undefined),
  openDeviceChangePrompt: vi.fn(async () => true)
}));

vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$app/paths', () => ({
  resolve: (path: string) => (path === '/login' ? '/login' : path)
}));
vi.mock('../state/device-change.svelte.js', () => ({
  openDeviceChangePrompt: mocks.openDeviceChangePrompt
}));

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];
let previousStatus = app.status;
let previousUpgradeNoticeOpen = false;

beforeEach(() => {
  previousStatus = app.status;
  previousUpgradeNoticeOpen = app.upgradeNoticeOpen;
  app.upgradeNoticeOpen = false;
  mocks.goto.mockClear();
  mocks.openDeviceChangePrompt.mockClear();
  window.history.replaceState({}, '', '/settings?tab=devices');
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
  app.status = previousStatus;
  app.upgradeNoticeOpen = previousUpgradeNoticeOpen;
});

function setState(state: typeof app.status.state): void {
  app.status = { ...app.status, state };
}

async function mountStatus(): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(StatusBar, { target }));
  await tick();
  return target;
}

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

describe('C1 StatusBar error states (M-9)', () => {
  it('shows device_changed with a warning tone instead of normal review tone', async () => {
    setState('device_changed');
    const target = await mountStatus();
    const button = target.querySelector<HTMLButtonElement>('button.status')!;
    expect(button.classList.contains('warning')).toBe(true);
    expect(button.classList.contains('review')).toBe(false);
    expect(button.textContent).toContain('기기 확인 필요');
  });

  it('shows upgrade_required with a danger tone', async () => {
    setState('upgrade_required');
    const target = await mountStatus();
    const button = target.querySelector<HTMLButtonElement>('button.status')!;
    expect(button.classList.contains('danger')).toBe(true);
    expect(button.classList.contains('review')).toBe(false);
    expect(button.textContent).toContain('앱 업데이트 필요');
  });

  it('sends auth_required and device_revoked clicks to login with next', async () => {
    for (const state of ['auth_required', 'device_revoked'] as const) {
      setState(state);
      const target = await mountStatus();
      target.querySelector<HTMLButtonElement>('button.status')!.click();
      await flush();
      expect(mocks.goto).toHaveBeenLastCalledWith(
        `/login?next=${encodeURIComponent('/settings?tab=devices')}`
      );
      await unmount(instances.pop()!);
    }
  });

  it('reopens D12 for device_changed and opens the update notice for upgrade_required', async () => {
    setState('device_changed');
    const target = await mountStatus();
    target.querySelector<HTMLButtonElement>('button.status')!.click();
    await flush();
    expect(mocks.openDeviceChangePrompt).toHaveBeenCalledTimes(1);
    expect(mocks.goto).not.toHaveBeenCalled();

    setState('upgrade_required');
    await tick();
    target.querySelector<HTMLButtonElement>('button.status')!.click();
    await flush();
    expect(app.upgradeNoticeOpen).toBe(true);
    expect(mocks.goto).not.toHaveBeenCalled();
  });
});
