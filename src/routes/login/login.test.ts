// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import LoginPage from './+page.svelte';
import { formatLockTime, type LoginOutcome } from '#lib/ui/auth.js';

const mocks = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/login') },
  transport: {
    login: vi.fn(),
    logout: vi.fn()
  },
  app: {
    init: vi.fn(),
    status: { pending: 0, state: 'idle' },
    online: true
  },
  runtime: {
    db: {},
    start: vi.fn(),
    engine: { request: vi.fn() }
  }
}));

vi.mock('$app/state', () => ({ page: mocks.page }));
vi.mock('#lib/ui/state/app.svelte.js', () => ({ app: mocks.app }));
vi.mock('#lib/ui/runtime.js', () => ({ getRuntime: () => mocks.runtime }));
vi.mock('#lib/client/index.js', () => ({
  getSyncState: vi.fn(async () => ({ device_id: '' })),
  applyLoginDevice: vi.fn(async () => ({ changed: false, pending: 0, mediaPending: 0 })),
  adoptPendingForNewDevice: vi.fn(),
  discardPendingForNewDevice: vi.fn()
}));
vi.mock('#lib/ui/auth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#lib/ui/auth.js')>();
  return { ...actual, createHttpLoginTransport: () => mocks.transport };
});

const instances: ReturnType<typeof mount>[] = [];
const targets: HTMLElement[] = [];

async function flush(): Promise<void> {
  await tick();
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 40): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

function mountLogin(): { target: HTMLElement; instance: ReturnType<typeof mount> } {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  const instance = mount(LoginPage, { target });
  instances.push(instance);
  return { target, instance };
}

function passwordInput(target: HTMLElement): HTMLInputElement {
  const input = target.querySelector<HTMLInputElement>('input[type="password"]');
  if (!input) throw new Error('password input missing');
  return input;
}

function submitButton(target: HTMLElement): HTMLButtonElement {
  const button = target.querySelector<HTMLButtonElement>('form button[type="submit"]');
  if (!button) throw new Error('submit button missing');
  return button;
}

async function submitPassword(target: HTMLElement, value: string): Promise<void> {
  const input = passwordInput(target);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  target
    .querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}

beforeEach(() => {
  mocks.transport.login.mockReset();
  mocks.transport.logout.mockReset();
});

afterEach(async () => {
  vi.useRealTimers();
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('P01 login screen state copy', () => {
  it('shows the validation message for an empty password and does not call the server', async () => {
    const { target } = mountLogin();
    await flush();
    const form = target.querySelector('form');
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();

    expect(target.textContent).toContain('비밀번호를 입력하세요.');
    expect(passwordInput(target).closest('.field')?.classList.contains('invalid')).toBe(true);
    expect(mocks.transport.login).not.toHaveBeenCalled();
    expect(submitButton(target).disabled).toBe(false);
  });

  it('shows remaining attempts for wrong passwords and never exposes server English', async () => {
    mocks.transport.login.mockResolvedValue({
      ok: false,
      code: 'unauthorized',
      message: 'Invalid password',
      remainingAttempts: 2,
      offline: false
    } satisfies LoginOutcome);
    const { target } = mountLogin();
    await flush();
    await submitPassword(target, 'wrong-password');

    await waitFor(() =>
      (target.textContent ?? '').includes(
        '비밀번호가 올바르지 않습니다. 2회 더 실패하면 15분 동안 로그인할 수 없습니다.'
      )
    );
    expect(target.textContent).toContain('5회 연속 실패 시 15분 뒤 다시 시도할 수 있습니다.');
    expect(target.textContent).not.toContain('Invalid password');
    expect(target.textContent).not.toContain('최초 비밀번호는 서버 환경 변수로 설정됩니다.');
    expect(passwordInput(target).closest('.field')?.classList.contains('invalid')).toBe(true);
    expect(submitButton(target).disabled).toBe(false);
  });

  it('hides server validation JSON errors behind the Korean validation copy', async () => {
    mocks.transport.login.mockResolvedValue({
      ok: false,
      code: 'invalid_input',
      message: 'Request validation failed',
      offline: false
    } satisfies LoginOutcome);
    const { target } = mountLogin();
    await flush();
    await submitPassword(target, 'x');

    await waitFor(() => (target.textContent ?? '').includes('비밀번호를 입력하세요.'));
    expect(target.textContent).not.toContain('Request validation failed');
  });

  it('disables input and button while locked, shows local release time and cleans its timer on unmount', async () => {
    let lockedUntil = 0;
    mocks.transport.login.mockImplementation(async () => {
      lockedUntil = Date.now() + 15 * 60_000;
      return {
        ok: false,
        code: 'unauthorized',
        message: 'Invalid password',
        remainingAttempts: 0,
        lockedUntil,
        offline: false
      } satisfies LoginOutcome;
    });
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const { target, instance } = mountLogin();
    await flush();
    await submitPassword(target, 'wrong-password');

    await waitFor(() => passwordInput(target).disabled);
    expect(passwordInput(target).placeholder).toBe('비밀번호 입력 잠김');
    expect(submitButton(target).disabled).toBe(true);
    expect(submitButton(target).textContent?.trim()).toMatch(/^\d+분 뒤 다시 시도$/);
    expect(target.textContent).toContain(
      `5회 연속 실패했습니다. ${formatLockTime(lockedUntil)} 이후 다시 시도할 수 있습니다.`
    );
    expect(target.textContent).not.toContain('Invalid password');

    await unmount(instance);
    instances.splice(instances.indexOf(instance), 1);
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it('restores the input and button after the lock release time passes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 14, 32, 0));
    const lockedUntil = Date.now() + 15 * 60_000;
    mocks.transport.login.mockResolvedValue({
      ok: false,
      code: 'unauthorized',
      message: 'Invalid password',
      remainingAttempts: 0,
      lockedUntil,
      offline: false
    } satisfies LoginOutcome);
    const { target } = mountLogin();
    await vi.advanceTimersByTimeAsync(0);
    const input = passwordInput(target);
    input.value = 'wrong-password';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    target
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
    await tick();
    await waitFor(() => passwordInput(target).disabled);

    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000);
    await tick();

    expect(passwordInput(target).disabled).toBe(false);
    expect(passwordInput(target).placeholder).toBe('');
    expect(submitButton(target).disabled).toBe(false);
    expect(submitButton(target).textContent?.trim()).toBe('로그인');
    expect(target.textContent).not.toContain('5회 연속 실패했습니다.');
  });
});
