<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import Icon from './Icon.svelte';
  import { app } from '../state/app.svelte.js';
  import { formatDateTime, formatInterval } from '../format.js';

  let { compact = false }: { compact?: boolean } = $props();

  const statusText = $derived.by(() => {
    const status = app.status;
    if (status.state === 'syncing') return '동기화 중…';
    if (status.state === 'auth_required') return '다시 로그인 필요';
    if (status.state === 'device_revoked') return '이 기기는 폐기됨 · 다시 로그인';
    if (status.state === 'device_changed') return '기기 확인 필요';
    if (status.state === 'upgrade_required') return '앱 업데이트 필요';
    if (status.state === 'error') return '동기화 오류';
    if (!app.online || status.state === 'offline') {
      return status.pending > 0 ? `오프라인 · 미전송 ${status.pending}건` : '오프라인';
    }
    if (status.pending > 0) {
      return status.mediaPending > 0
        ? `미전송 ${status.pending}건 · 미디어 ${status.mediaPending}개`
        : `미전송 ${status.pending}건`;
    }
    return status.lastSyncedAt ? `동기화됨 · ${formatDateTime(status.lastSyncedAt)}` : '동기화됨';
  });

  const tone = $derived(
    app.status.state === 'auth_required' ||
      app.status.state === 'device_revoked' ||
      app.status.state === 'error'
      ? 'danger'
      : app.status.state === 'syncing'
        ? 'learning'
        : !app.online || app.status.state === 'offline'
          ? 'warning'
          : 'review'
  );

  async function activate(): Promise<void> {
    const state = app.status.state;
    if (state === 'auth_required' || state === 'device_revoked' || state === 'device_changed') {
      await goto(resolve('/login'));
      return;
    }
    if (state === 'upgrade_required') {
      window.location.reload();
      return;
    }
    await app.syncNow();
  }
</script>

<button type="button" class="status {tone}" class:compact onclick={activate}>
  <Icon name={app.status.state === 'syncing' ? 'sync' : 'clock'} />
  <span class="text">{statusText}</span>
  {#if !compact && app.status.clockSkewWarning}
    <span class="skew" title="기기 시계 확인">
      시계 오차 {formatInterval(Math.abs(app.status.clockSkewMs))}
    </span>
  {/if}
</button>

<style>
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 36px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: var(--dims-radius-sm);
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    text-align: left;
  }

  .status:hover {
    background: var(--dims-soft);
  }

  .text {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .review {
    color: var(--dims-review);
  }

  .warning {
    color: var(--dims-learning);
  }

  .danger {
    color: var(--dims-danger);
  }

  .learning {
    color: var(--dims-learning);
  }

  .skew {
    color: var(--dims-danger);
  }

  .compact {
    min-height: 28px;
    justify-content: center;
  }
</style>
