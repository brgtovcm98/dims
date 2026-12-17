<script lang="ts">
  import { page } from '$app/state';
  import Button from '#lib/ui/components/Button.svelte';
  import TextField from '#lib/ui/components/TextField.svelte';
  import Icon from '#lib/ui/components/Icon.svelte';
  import { app } from '#lib/ui/state/app.svelte.js';
  import { deviceChange, openDeviceChangePrompt } from '#lib/ui/state/device-change.svelte.js';
  import { getRuntime } from '#lib/ui/runtime.js';
  import {
    INITIAL_SYNC_HINT,
    INITIAL_SYNC_TITLE,
    initialSyncCountLabel
  } from '#lib/ui/login-sync.js';
  import { createHttpLoginTransport, loginErrorMessage, loginLockState } from '#lib/ui/auth.js';
  import { applyLoginDevice, getSyncState } from '#lib/client/index.js';
  import { onDestroy, onMount } from 'svelte';

  const transport = createHttpLoginTransport();
  const LOCK_TICK_MS = 1000;

  let password = $state('');
  let showPassword = $state(false);
  let error = $state('');
  let submitting = $state(false);
  let phase = $state<'form' | 'syncing' | 'device'>('form');
  let lockedUntil = $state<number | null>(null);
  let nowMs = $state(Date.now());
  let lockTimer: ReturnType<typeof setInterval> | null = null;

  const lockState = $derived(loginLockState(lockedUntil, nowMs));
  const pullProgress = $derived(app.status.pullProgress ?? { notes: 0, media: 0 });

  onMount(() => {
    app.init();
    void reopenPendingDeviceChange();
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
        phase = 'device';
        deviceChange.show({
          pending: device.pending,
          mediaPending: device.mediaPending,
          onResolved: () => finishStartup(outcome.redirectTo)
        });
        return;
      }
      await finishStartup(outcome.redirectTo);
    } finally {
      submitting = false;
    }
  }

  async function reopenPendingDeviceChange(): Promise<void> {
    const opened = await openDeviceChangePrompt(() => finishStartup());
    if (opened) phase = 'device';
  }

  async function finishStartup(redirectTo?: string): Promise<void> {
    phase = 'syncing';
    const runtime = getRuntime();
    await runtime.start();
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
    window.location.assign(safeNext(redirectTo ?? nextUrl));
  }
</script>

{#snippet brandMark()}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M9 4H7a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2" />
    <rect x="9" y="2.5" width="6" height="3.5" rx="1" fill="currentColor" stroke="none" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </svg>
{/snippet}

<svelte:head>
  <title>로그인 · Dims</title>
</svelte:head>

<div class="login-shell">
  <div class="login-wrap">
    {#if phase !== 'syncing'}
      <header class="brand-mobile">
        <div class="brand-row">
          <span class="mark mark-sm" aria-hidden="true">{@render brandMark()}</span>
          <h1>Dims</h1>
        </div>
        <p class="brand-sub">오프라인 우선 간격 반복 학습</p>
      </header>
    {/if}

    <div class="login-card">
      {#if phase !== 'syncing'}
        <div class="brand-desktop">
          <span class="mark" aria-hidden="true">{@render brandMark()}</span>
          <h1>Dims</h1>
          <p class="brand-sub">개인 학습 공간에 로그인하세요</p>
        </div>
      {/if}

      {#if phase === 'form'}
        <form
          class="form"
          onsubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div class="field-wrap">
            <TextField
              label="비밀번호"
              type={showPassword ? 'text' : 'password'}
              bind:value={password}
              autocomplete="current-password"
              placeholder={lockState.placeholder}
              disabled={lockState.inputDisabled}
              error={error || undefined}
              onenter={() => void submit()}
            >
              {#snippet action()}
                <button
                  type="button"
                  class="toggle"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                  disabled={lockState.inputDisabled}
                  onclick={() => {
                    showPassword = !showPassword;
                  }}
                >
                  <span class="toggle-icon" aria-hidden="true">
                    <Icon name={showPassword ? 'eyeOff' : 'eye'} size={18} />
                  </span>
                  <span class="toggle-text">{showPassword ? '숨기기' : '보기'}</span>
                </button>
              {/snippet}
            </TextField>
          </div>
          {#if lockState.locked}
            <p class="lock-notice" role="status">{lockState.notice}</p>
          {/if}
          <p class="hint">5회 연속 실패 시 15분 뒤 다시 시도할 수 있습니다.</p>
          <div class="submit">
            <Button
              type="submit"
              variant="primary"
              full
              loading={submitting}
              disabled={lockState.buttonDisabled}
            >
              {lockState.buttonLabel}
            </Button>
          </div>
        </form>
      {:else if phase === 'syncing'}
        <div class="syncing" aria-live="polite">
          <span class="sync-icon" aria-hidden="true">
            <Icon name="sync" size={24} />
          </span>
          <h2>{INITIAL_SYNC_TITLE}</h2>
          <p class="sync-count">
            {initialSyncCountLabel(pullProgress.notes, pullProgress.media)}
          </p>
          <div class="progress">
            <div class="progress-track" role="progressbar" aria-label="초기 전체 동기화">
              <div class="progress-fill"></div>
            </div>
            <p class="progress-label">초기 전체 동기화</p>
          </div>
          <p class="sync-hint">{INITIAL_SYNC_HINT}</p>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .login-shell {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: var(--dims-space-3);
    background: var(--dims-canvas);
  }

  .login-wrap {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-3);
  }

  .login-card {
    width: min(var(--dims-auth-card-w), 100%);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-3);
    padding: 40px 36px 36px;
    background: var(--dims-paper);
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-lg);
  }

  .brand-desktop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
  }

  .brand-mobile {
    display: none;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    text-align: center;
  }

  .brand-row {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
  }

  .mark {
    display: inline-grid;
    place-items: center;
    width: var(--dims-brand-mark);
    height: var(--dims-brand-mark);
    color: var(--dims-ink);
    flex: 0 0 auto;
  }

  .mark-sm {
    width: var(--dims-brand-mark-sm);
    height: var(--dims-brand-mark-sm);
  }

  .mark svg {
    width: 100%;
    height: 100%;
    display: block;
  }

  .brand-desktop h1,
  .brand-mobile h1 {
    margin: 0;
    font-size: var(--dims-text-xl);
    line-height: 1.25;
    font-weight: 700;
  }

  .brand-sub {
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink-muted);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .field-wrap {
    order: 1;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    line-height: 1;
  }

  .toggle:hover:not(:disabled) {
    color: var(--dims-ink);
  }

  .toggle:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .toggle-icon {
    display: inline-flex;
  }

  .toggle-text {
    display: none;
  }

  .lock-notice {
    order: 2;
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-danger);
  }

  .hint {
    order: 3;
    margin: 0;
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-regular);
    line-height: var(--dims-leading-normal);
    color: var(--dims-ink-muted);
  }

  .submit {
    order: 4;
    display: flex;
  }

  .submit :global(.btn) {
    height: var(--dims-field-h);
    min-height: var(--dims-field-h);
  }

  .syncing {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-2);
    text-align: center;
    padding: var(--dims-space-1) 0;
  }

  .sync-icon {
    display: grid;
    place-items: center;
    width: var(--dims-sync-icon);
    height: var(--dims-sync-icon);
    border-radius: 50%;
    background: var(--dims-soft);
    color: var(--dims-ink);
  }

  .syncing h2 {
    margin: 0;
    font-size: var(--dims-text-lg);
    line-height: 1.35;
    font-weight: 700;
  }

  .sync-count {
    font-size: var(--dims-text-md);
    color: var(--dims-body);
  }

  .progress {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .progress-track {
    width: 100%;
    height: var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-active);
    overflow: hidden;
  }

  .progress-fill {
    width: 38%;
    height: 100%;
    border-radius: inherit;
    background: var(--dims-ink);
    animation: dims-indeterminate 1.4s ease-in-out infinite;
  }

  .progress-label {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
    text-align: left;
  }

  .sync-hint {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  @keyframes dims-indeterminate {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(265%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .progress-fill {
      width: 100%;
      opacity: 0.35;
      animation: none;
    }
  }

  @media (max-width: 767px) {
    .login-shell {
      padding: var(--dims-space-2);
    }

    .login-card {
      padding: var(--dims-space-3);
    }

    .brand-desktop {
      display: none;
    }

    .brand-mobile {
      display: flex;
    }

    .toggle-icon {
      display: none;
    }

    .toggle-text {
      display: inline;
    }

    .hint {
      order: 4;
      text-align: center;
    }

    .submit {
      order: 3;
    }
  }

  @media (max-height: 500px) and (orientation: landscape) {
    .login-card {
      width: min(520px, 100%);
      flex-direction: row;
      align-items: center;
      gap: var(--dims-space-3);
      padding: var(--dims-space-4);
    }

    .brand-desktop {
      flex: 1;
    }

    .form,
    .syncing {
      flex: 1;
      min-width: 0;
    }
  }
</style>
