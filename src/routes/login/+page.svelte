<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/ui/components/Button.svelte';
  import TextField from '#lib/ui/components/TextField.svelte';
  import AlertBanner from '#lib/ui/components/AlertBanner.svelte';
  import ConfirmDialog from '#lib/ui/components/ConfirmDialog.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import {
    createHttpLoginTransport,
    loginErrorMessage,
    loginLockState,
    type LoginOutcome
  } from '#lib/ui/auth.js';
  import {
    adoptPendingForNewDevice,
    applyLoginDevice,
    discardPendingForNewDevice,
    getSyncState,
    type LoginDeviceResult
  } from '#lib/client/index.js';
  import { onDestroy, onMount } from 'svelte';

  const transport = createHttpLoginTransport();
  const LOCK_TICK_MS = 1000;

  let password = $state('');
  let error = $state('');
  let submitting = $state(false);
  let phase = $state<'form' | 'syncing' | 'device'>('form');
  let lockedUntil = $state<number | null>(null);
  let nowMs = $state(Date.now());
  let lockTimer: ReturnType<typeof setInterval> | null = null;
  let pendingDevice = $state<(LoginDeviceResult & { outcome: LoginOutcome }) | null>(null);
  let busyDevice = $state(false);
  let syncMessage = $state('초기 동기화를 준비하고 있습니다…');

  const lockState = $derived(loginLockState(lockedUntil, nowMs));

  onMount(() => {
    app.init();
  });

  onDestroy(clearLockTimer);

  function clearLockTimer(): void {
    if (lockTimer !== null) {
      clearInterval(lockTimer);
      lockTimer = null;
    }
  }

  function startLockTimer(): void {
    clearLockTimer();
    lockTimer = setInterval(() => {
      nowMs = Date.now();
      if (lockedUntil !== null && nowMs >= lockedUntil) {
        lockedUntil = null;
        error = '';
        password = '';
        nowMs = Date.now();
        clearLockTimer();
      }
    }, LOCK_TICK_MS);
  }

  function clearLock(): void {
    lockedUntil = null;
    nowMs = Date.now();
    error = '';
    password = '';
    clearLockTimer();
  }

  const nextUrl = $derived(safeNext(page.url.searchParams.get('next')));

  function safeNext(raw: string | null): string {
    if (!raw) return '/';
    try {
      const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
      const url = new URL(raw, origin);
      if (url.origin !== origin) return '/';
      return `${url.pathname}${url.search}`;
    } catch {
      return '/';
    }
  }

  async function submit(): Promise<void> {
    if (submitting || lockState.locked) return;
    if (!password) {
      error = loginErrorMessage({
        ok: false,
        code: 'invalid_input',
        message: '',
        offline: false
      });
      return;
    }
    submitting = true;
    error = '';

    try {
      const runtime = getRuntime();
      const state = await getSyncState(runtime.db);
      const outcome = await transport.login({
        password,
        deviceId: state.device_id || null
      });

      if (!outcome.ok) {
        if (outcome.lockedUntil !== undefined) {
          lockedUntil = outcome.lockedUntil;
          nowMs = Date.now();
          error = '';
          password = '';
          startLockTimer();
          return;
        }
        error = loginErrorMessage(outcome, Date.now());
        return;
      }

      clearLock();

      const device = await applyLoginDevice(runtime.db, outcome.deviceId, runtime.engine);
      if (device.changed && (device.pending > 0 || device.mediaPending > 0)) {
        pendingDevice = { ...device, outcome };
        phase = 'device';
        return;
      }
      await finishLogin(outcome);
    } finally {
      submitting = false;
    }
  }

  async function finishLogin(outcome: LoginOutcome): Promise<void> {
    if (!outcome.ok) return;
    phase = 'syncing';
    const runtime = getRuntime();
    runtime.start();
    syncMessage = '초기 동기화 중입니다. 로컬 사본을 준비하고 있습니다…';
    const result = await runtime.engine.request('startup', { counts: true });

    if (result.state === 'auth_required' || result.state === 'device_revoked') {
      phase = 'form';
      error = '세션이 확인되지 않았습니다. 다시 로그인해 주세요.';
      return;
    }
    if (result.state === 'upgrade_required') {
      phase = 'form';
      error = '앱 업데이트가 필요합니다. 새로고침해 주세요.';
      return;
    }
    if (result.state === 'offline' || result.state === 'error') {
      phase = 'form';
      error = '동기화하지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.';
      return;
    }
    window.location.assign(safeNext(outcome.redirectTo ?? nextUrl));
  }

  async function adoptPending(): Promise<void> {
    if (!pendingDevice) return;
    busyDevice = true;
    try {
      await adoptPendingForNewDevice(getRuntime().db);
      getRuntime().engine.resume();
      const outcome = pendingDevice.outcome;
      pendingDevice = null;
      await finishLogin(outcome);
    } finally {
      busyDevice = false;
    }
  }

  async function discardPending(): Promise<void> {
    if (!pendingDevice) return;
    busyDevice = true;
    try {
      await discardPendingForNewDevice(getRuntime().db);
      getRuntime().engine.resume();
      const outcome = pendingDevice.outcome;
      pendingDevice = null;
      await finishLogin(outcome);
    } finally {
      busyDevice = false;
    }
  }
</script>

<svelte:head>
  <title>로그인 · Dims</title>
</svelte:head>

<div class="login-shell">
  <div class="login-card">
    <div class="brand">
      <span class="mark">D</span>
      <div>
        <h1>Dims</h1>
        <p class="muted">간격 반복 학습</p>
      </div>
    </div>

    {#if phase === 'form'}
      <form
        class="form"
        onsubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <TextField
          label="비밀번호"
          type="password"
          bind:value={password}
          autocomplete="current-password"
          placeholder={lockState.placeholder}
          disabled={lockState.inputDisabled}
          error={error || undefined}
          onenter={() => void submit()}
        />
        {#if lockState.locked}
          <p class="lock-notice" role="status">{lockState.notice}</p>
        {/if}
        <Button
          type="submit"
          variant="primary"
          full
          loading={submitting}
          disabled={lockState.buttonDisabled}
        >
          {lockState.buttonLabel}
        </Button>
      </form>
      <p class="hint">5회 연속 실패 시 15분 뒤 다시 시도할 수 있습니다.</p>
    {:else if phase === 'syncing'}
      <div class="syncing" aria-live="polite">
        <span class="spinner" aria-hidden="true"></span>
        <p>{syncMessage}</p>
        <p class="muted small">
          {#if app.status.pending > 0}
            미전송 {app.status.pending}건
          {:else if app.status.state === 'idle'}
            동기화 완료
          {:else}
            {app.status.state === 'offline' ? '오프라인' : '동기화 중'}
          {/if}
        </p>
      </div>
    {/if}
  </div>
</div>

<ConfirmDialog
  open={phase === 'device' && pendingDevice !== null}
  title="기기 변경 확인"
  description="로그인한 기기가 이전과 다릅니다. 이 기기에 남은 미전송 변경을 어떻게 할까요?"
  confirmLabel="새 기기로 보내기"
  cancelLabel="버리기"
  busy={busyDevice}
  dismissible={false}
  onconfirm={adoptPending}
  oncancel={discardPending}
>
  {#if pendingDevice}
    <AlertBanner tone="warning" title="미전송 데이터">
      변경 {pendingDevice.pending}건 · 미업로드 미디어 {pendingDevice.mediaPending}개
    </AlertBanner>
    <p class="muted small">
      "새 기기로 보내기"는 대기 중인 변경을 새 기기 번호로 다시 보냅니다. "버리기"는 이 기기의 로컬
      사본을 서버 상태로 되돌립니다.
    </p>
  {/if}
</ConfirmDialog>

<style>
  .login-shell {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: var(--dims-space-3);
    background:
      radial-gradient(circle at 20% 10%, var(--dims-soft), transparent 45%), var(--dims-canvas);
  }

  .login-card {
    width: min(380px, 100%);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-3);
    padding: var(--dims-space-4);
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--dims-space-2);
  }

  .mark {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-weight: 800;
    font-size: var(--dims-text-lg);
  }

  .brand h1 {
    font-size: var(--dims-text-xl);
  }

  .brand p {
    font-size: var(--dims-text-sm);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .hint {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .lock-notice {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-danger);
  }

  .syncing {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    text-align: center;
    padding: var(--dims-space-2) 0;
  }

  .spinner {
    width: 22px;
    height: 22px;
    border: 2px solid var(--dims-border);
    border-top-color: var(--dims-ink);
    border-radius: 50%;
    animation: spin 800ms linear infinite;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-height: 500px) and (orientation: landscape) {
    .login-card {
      width: min(520px, 100%);
      flex-direction: row;
      align-items: center;
      gap: var(--dims-space-3);
    }

    .brand {
      flex: 1;
    }

    .form,
    .syncing,
    .hint {
      flex: 1;
    }
  }
</style>
