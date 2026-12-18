<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import { dialogFocus } from '../components/dialog-focus.js';
  import StatusPill from '../components/StatusPill.svelte';
  import { MEDIA_CACHE_LIMIT_BYTES } from '#lib/client/index.js';
  import { app } from '../state/app.svelte.js';
  import { formatDateTime } from '../format.js';
  import type { DeviceItem } from './api.js';
  import {
    formatBytes,
    formatClockOffset,
    persistedStorageLabel,
    shortSha,
    storageUsageLabel,
    syncResultMessage
  } from './model.js';
  import type { SettingsState } from './state.svelte.js';
  import InstallGuideCard from './InstallGuideCard.svelte';

  let { settingsState, active }: { settingsState: SettingsState; active: boolean } = $props();

  let resetOpen = $state(false);
  let resetBusy = $state(false);
  let resetSyncing = $state(false);
  let resetError = $state('');
  let revokeTarget = $state<DeviceItem | null>(null);
  let revokeBusy = $state(false);
  let resetPendingSnapshot = $state({ changes: 0, media: 0 });

  const hasPendingReset = $derived(
    resetOpen && (resetPendingSnapshot.changes > 0 || resetPendingSnapshot.media > 0)
  );
  const resetPendingDescription =
    '이 기기의 로컬 데이터와 로그인 정보가 삭제됩니다. 아직 서버로 전송되지 않은 변경 사항이 남아 있어 먼저 동기화하는 것을 권장합니다.';

  $effect(() => {
    if (!active) return;
    if (!app.online) {
      if (
        settingsState.devices.length > 0 ||
        settingsState.devicesLoaded ||
        settingsState.devicesLoading ||
        settingsState.devicesError
      ) {
        settingsState.clearDevicesOffline();
      }
      return;
    }
    if (
      !settingsState.devicesLoading &&
      !settingsState.devicesLoaded &&
      !settingsState.devicesError
    ) {
      void settingsState.loadDevices();
    }
  });

  function reportSyncResult(result: Awaited<ReturnType<SettingsState['syncNow']>>): void {
    app.toast(syncResultMessage(result.state, app.online));
  }

  async function syncNow(): Promise<void> {
    const result = await settingsState.syncNow();
    reportSyncResult(result);
  }

  async function syncBeforeReset(): Promise<void> {
    if (resetSyncing || resetBusy) return;
    resetSyncing = true;
    resetError = '';
    try {
      const result = await settingsState.syncNow();
      const pending = await settingsState.refreshPending();
      resetPendingSnapshot = { changes: pending.changes, media: pending.media };
      reportSyncResult(result);
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '동기화하지 못했습니다.');
    } finally {
      resetSyncing = false;
    }
  }

  async function openReset(): Promise<void> {
    try {
      const pending = await settingsState.refreshPending();
      resetPendingSnapshot = { changes: pending.changes, media: pending.media };
      resetError = '';
      resetOpen = true;
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '초기화 확인을 열지 못했습니다.');
    }
  }

  function initialResetFocus(dialog: HTMLElement): HTMLElement | null {
    const buttons = [...dialog.querySelectorAll<HTMLButtonElement>('.reset-footer button')];
    const cancel = buttons.find(
      (button) => button.textContent?.trim() === '취소' && !button.disabled
    );
    return cancel ?? buttons.find((button) => !button.disabled) ?? dialog;
  }

  async function confirmReset(): Promise<void> {
    if (resetBusy) return;
    if (!app.online) {
      app.toast('오프라인이라 초기화하지 않음');
      return;
    }
    resetBusy = true;
    resetError = '';
    try {
      const outcome = await settingsState.resetDevice(resetPendingSnapshot);
      if (outcome.status === 'offline') {
        app.toast('오프라인이라 초기화하지 않음');
        return;
      }
      if (outcome.status === 'pending_changed') {
        const pending = await settingsState.refreshPending();
        resetPendingSnapshot = { changes: pending.changes, media: pending.media };
        return;
      }
      if (outcome.status === 'unavailable') {
        resetError = outcome.offline
          ? '네트워크에 연결할 수 없어 초기화하지 않음'
          : `서버 확인에 실패해 초기화하지 않음: ${outcome.message}`;
        app.toast(resetError);
        return;
      }
      if (outcome.status === 'sync_failed') {
        resetError = '서버 동기화에 실패해 초기화하지 않음. 로컬 데이터는 그대로 유지됩니다.';
        app.toast(resetError);
        return;
      }
      resetOpen = false;
      if (outcome.sync.state === 'idle') {
        app.toast('이 기기를 초기화하고 서버와 다시 동기화했습니다.');
      } else {
        app.toast('초기화했지만 동기화를 끝내지 못했습니다.');
      }
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '기기를 초기화하지 못했습니다.');
    } finally {
      resetBusy = false;
    }
  }

  async function confirmRevoke(): Promise<void> {
    if (!revokeTarget || revokeBusy) return;
    revokeBusy = true;
    try {
      const outcome = await settingsState.revokeDevice(revokeTarget.id);
      if (outcome.ok) {
        app.toast('기기를 폐기했습니다.');
        revokeTarget = null;
      } else {
        revokeTarget = null;
        app.toast(outcome.message);
      }
    } finally {
      revokeBusy = false;
    }
  }

  function reloadDevices(): void {
    void settingsState.loadDevices();
  }
</script>

{#if active}
  <div class="stack">
    <section class="card settings-card">
      <div class="section-intro">
        <h2>이 기기 (오프라인 사용 가능)</h2>
        <p class="muted small">이 기기에 저장된 학습 데이터와 미디어 캐시 상태를 관리합니다.</p>
      </div>

      <div class="device-summary">
        <div class="summary-stat">
          <span class="stat-label">기기 이름</span>
          <strong>{settingsState.deviceName}</strong>
        </div>
        <div class="summary-stat">
          <span class="stat-label">미전송</span>
          <strong>
            {settingsState.pendingChanges}건 · 미디어 {settingsState.pendingMedia}개
          </strong>
        </div>
        <div class="summary-stat">
          <span class="stat-label">마지막 동기화</span>
          <strong>
            {formatDateTime(settingsState.lastSyncedAt)} (오차 {formatClockOffset(
              settingsState.clockOffsetMs
            )})
          </strong>
        </div>
        <div class="summary-stat">
          <span class="stat-label">미디어 캐시</span>
          <strong>
            {formatBytes(settingsState.mediaCacheBytes)} / {formatBytes(MEDIA_CACHE_LIMIT_BYTES)}
          </strong>
        </div>
      </div>

      {#if settingsState.failedMedia.length > 0}
        <AlertBanner
          tone="warning"
          title={`업로드 실패 미디어 ${settingsState.failedMedia.length}개`}
        >
          <ul class="error-list">
            {#each settingsState.failedMedia as item (item.sha256)}
              <li><span class="mono">{shortSha(item.sha256)}</span> · {item.error}</li>
            {/each}
          </ul>
        </AlertBanner>
      {/if}

      {#if settingsState.countMismatch}
        <AlertBanner tone="warning" title="건수 불일치">
          로컬 사본 건수가 서버와 다릅니다. 문제가 이어지면 아래에서 이 기기를 초기화해 서버 상태와
          다시 맞추세요.
        </AlertBanner>
      {/if}

      {#if settingsState.syncErrors.length > 0}
        <AlertBanner tone="alert" title="동기화 오류">
          <ul class="error-list">
            {#each settingsState.syncErrors as message (message)}
              <li>{message}</li>
            {/each}
          </ul>
        </AlertBanner>
      {/if}

      <div class="actions">
        <Button
          variant="primary"
          loading={app.status.state === 'syncing'}
          onclick={() => void syncNow()}
        >
          지금 동기화
        </Button>
        <Button variant="secondary" disabled={!app.online} onclick={() => void openReset()}>
          이 기기 초기화
        </Button>
        <a class="secondary-link" href="#install-guide">앱 설치 안내</a>
      </div>
      {#if !app.online}
        <p class="muted small">이 기기 초기화는 인터넷 연결 시 사용할 수 있습니다.</p>
      {/if}

      <details class="device-details">
        <summary>상세</summary>
        <dl class="rows">
          <div class="row">
            <dt>기기 ID</dt>
            <dd class="mono">{settingsState.deviceId || '—'}</dd>
          </div>
          <div class="row">
            <dt>업로드 실패 미디어</dt>
            <dd>{settingsState.failedMedia.length}개</dd>
          </div>
          <div class="row">
            <dt>마지막 동기화</dt>
            <dd>{formatDateTime(settingsState.lastSyncedAt)}</dd>
          </div>
          <div class="row">
            <dt>시계 오차</dt>
            <dd>{formatClockOffset(settingsState.clockOffsetMs)}</dd>
          </div>
          <div class="row">
            <dt>저장소 사용량</dt>
            <dd>
              {storageUsageLabel(
                settingsState.storageEstimateSupported,
                settingsState.storageUsageBytes,
                settingsState.storageQuotaBytes
              )}
            </dd>
          </div>
          <div class="row">
            <dt>지속 저장</dt>
            <dd>{persistedStorageLabel(settingsState.persistedStorage)}</dd>
          </div>
          <div class="row">
            <dt>미디어 캐시 상한</dt>
            <dd>
              {formatBytes(MEDIA_CACHE_LIMIT_BYTES)} · 현재 {formatBytes(
                settingsState.mediaCacheBytes
              )}
            </dd>
          </div>
        </dl>
      </details>
    </section>

    <InstallGuideCard {settingsState} />

    <section class="card settings-card">
      <div class="section-head">
        <div class="section-intro">
          <h2>다른 기기 목록</h2>
          <p class="muted small">
            온라인 상태에서 연결된 다른 기기 세션을 확인하고 폐기할 수 있습니다.
          </p>
        </div>
        <span class="muted small">온라인 API</span>
      </div>
      {#if !app.online}
        <p class="offline-note">인터넷 연결 시 표시</p>
      {:else if settingsState.devicesLoading && settingsState.devices.length === 0}
        <p class="muted">기기 목록을 불러오는 중…</p>
      {:else if settingsState.devicesError}
        <AlertBanner tone="alert" title="기기 목록을 불러오지 못했습니다">
          {settingsState.devicesError}
          {#snippet action()}
            <Button variant="secondary" onclick={reloadDevices}>다시 시도</Button>
          {/snippet}
        </AlertBanner>
      {:else if settingsState.devices.length === 0}
        <p class="muted">등록된 기기가 없습니다.</p>
      {:else}
        <div class="device-table-head" aria-hidden="true">
          <span>기기 이름</span>
          <span>마지막 동기화</span>
          <span>작업</span>
        </div>
        <ul class="device-list">
          {#each settingsState.devices as device (device.id)}
            <li class="device-row">
              <div class="device-title">
                <strong>{device.name}</strong>
                {#if device.current}
                  <StatusPill label="이 기기" tone="active" />
                {/if}
                {#if device.revokedAt !== null}
                  <StatusPill label="폐기됨" tone="danger" />
                {/if}
              </div>
              <div class="device-sync muted small">
                마지막 동기화 {formatDateTime(device.lastSyncAt)}
                {#if device.revokedAt !== null}
                  · 폐기 {formatDateTime(device.revokedAt)}
                {/if}
              </div>
              <div class="device-action">
                {#if !device.current && device.revokedAt === null}
                  <Button
                    variant="soft-danger"
                    ariaLabel={`${device.name} 폐기`}
                    onclick={() => (revokeTarget = device)}
                  >
                    폐기
                  </Button>
                {:else}
                  <span class="muted small">—</span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </div>
{/if}

{#if hasPendingReset}
  <div class="modal-overlay" role="presentation">
    <div
      class="reset-dialog"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      aria-labelledby="reset-pending-title"
      aria-describedby="reset-pending-desc"
      use:dialogFocus={{
        initialFocus: initialResetFocus,
        onEscape: () => {
          if (!resetBusy && !resetSyncing) resetOpen = false;
        }
      }}
    >
      <StatusPill label="주의 · 미전송 데이터 있음" tone="danger" />
      <h2 id="reset-pending-title">이 기기를 초기화할까요?</h2>
      <p id="reset-pending-desc" class="reset-desc">{resetPendingDescription}</p>
      <p class="reset-warning">
        {`미전송 변경 ${settingsState.pendingChanges}건 · 미디어 ${settingsState.pendingMedia}개 (초기화 시 이 기기에서 삭제됨)`}
      </p>
      <p class="muted small">다른 기기 폐기 시에는 해당 기기의 이후 동기화가 즉시 거부됩니다.</p>
      {#if !app.online}
        <AlertBanner tone="warning" title="오프라인이라 초기화하지 않음">
          인터넷 연결 후 다시 시도하세요. 로컬 사본은 그대로 유지됩니다.
        </AlertBanner>
      {/if}
      {#if resetError}
        <AlertBanner tone="alert" title="초기화하지 않음">{resetError}</AlertBanner>
      {/if}
      <div class="reset-footer">
        <Button
          variant="secondary"
          loading={resetSyncing}
          disabled={resetBusy || !app.online}
          onclick={() => void syncBeforeReset()}
        >
          먼저 동기화
        </Button>
        <div class="reset-footer-right">
          <Button
            variant="secondary"
            disabled={resetBusy || resetSyncing}
            onclick={() => (resetOpen = false)}
          >
            취소
          </Button>
          <Button
            variant="danger"
            loading={resetBusy}
            disabled={!app.online || resetSyncing}
            onclick={() => void confirmReset()}
          >
            그래도 초기화
          </Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<ConfirmDialog
  open={resetOpen && !hasPendingReset}
  title="이 기기 초기화"
  description="이 기기의 로컬 사본을 비우고 서버 상태로 전체 동기화합니다."
  confirmLabel="초기화"
  tone="danger"
  busy={resetBusy}
  confirmDisabled={!app.online}
  onconfirm={confirmReset}
  oncancel={() => (resetOpen = false)}
>
  {#if !app.online}
    <AlertBanner tone="warning" title="오프라인이라 초기화하지 않음">
      인터넷 연결 후 다시 시도하세요. 로컬 사본은 그대로 유지됩니다.
    </AlertBanner>
  {/if}
  {#if resetError}
    <AlertBanner tone="alert" title="초기화하지 않음">{resetError}</AlertBanner>
  {/if}
  <p class="muted small">초기화 후 서버에서 최신 데이터를 다시 받아옵니다.</p>
</ConfirmDialog>

<ConfirmDialog
  open={revokeTarget !== null}
  title="기기 폐기"
  description="폐기한 기기의 이후 동기화는 거부됩니다. 분실한 기기를 막을 때 사용하세요."
  confirmLabel="폐기"
  tone="danger"
  busy={revokeBusy}
  onconfirm={confirmRevoke}
  oncancel={() => (revokeTarget = null)}
>
  {#if revokeTarget}
    <p class="muted small">
      {revokeTarget.name} · 마지막 동기화 {formatDateTime(revokeTarget.lastSyncAt)}
    </p>
  {/if}
</ConfirmDialog>

<style>
  .card {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius-card);
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .settings-card {
    padding: 20px var(--dims-space-3);
    gap: 12px;
    border-color: var(--dims-line);
  }

  .section-intro {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .section-intro h2 {
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.4;
  }

  .small {
    font-size: var(--dims-text-xs);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    align-items: center;
  }

  .secondary-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-button-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    white-space: nowrap;
    text-decoration: none;
  }

  .secondary-link:hover {
    background: var(--dims-soft);
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .section-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .device-summary {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
    border-radius: var(--dims-radius-card);
    background: var(--dims-surface-tint);
  }

  .summary-stat {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .summary-stat strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .stat-label {
    font-size: var(--dims-text-xs);
    color: var(--dims-ink-muted);
  }

  .device-details {
    border-top: 1px solid var(--dims-line);
    padding-top: var(--dims-space-1);
  }

  .device-details > summary {
    cursor: pointer;
    font-size: var(--dims-text-sm);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  .device-details .rows {
    margin-top: var(--dims-space-1);
  }

  .rows {
    margin: 0;
    display: flex;
    flex-direction: column;
  }

  .row {
    display: flex;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: var(--dims-space-1) 0;
    border-bottom: 1px solid var(--dims-line);
    font-size: var(--dims-text-sm);
  }

  .row:last-child {
    border-bottom: 0;
  }

  .row dt {
    color: var(--dims-ink-muted);
  }

  .row dd {
    margin: 0;
    text-align: right;
    word-break: break-all;
  }

  .mono {
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
  }

  .error-list {
    margin: 0;
    padding-left: 18px;
  }

  .device-table-head {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1.2fr) 80px;
    gap: var(--dims-space-2);
    padding: 10px 12px;
    border: 1px solid var(--dims-line);
    border-bottom: 0;
    border-radius: var(--dims-radius-card) var(--dims-radius-card) 0 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .device-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
  }

  .device-table-head + .device-list {
    border-top: 0;
    border-radius: 0 0 var(--dims-radius-card) var(--dims-radius-card);
  }

  .device-row {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1.2fr) 80px;
    align-items: center;
    gap: var(--dims-space-2);
    padding: 10px 12px;
    border-bottom: 1px solid var(--dims-line);
  }

  .device-row:last-child {
    border-bottom: 0;
  }

  .device-title {
    display: flex;
    align-items: center;
    gap: var(--dims-space-1);
    flex-wrap: wrap;
    min-width: 0;
  }

  .device-title strong {
    font-size: var(--dims-text-sm);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .device-sync {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .device-action {
    display: flex;
    justify-content: flex-end;
  }

  .offline-note {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .modal-overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
    background: var(--dims-dialog-scrim);
  }

  .reset-dialog {
    width: min(var(--dims-dialog-width-narrow), 100%);
    max-height: min(85vh, 680px);
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    border: 1px solid var(--dims-line);
    background: var(--dims-paper);
    border-radius: var(--dims-dialog-radius);
    box-shadow: var(--dims-shadow-dialog);
  }

  .reset-dialog h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-dialog-title-size);
    line-height: var(--dims-dialog-title-line-height);
    font-weight: 700;
  }

  .reset-desc {
    margin: 0;
    font-size: var(--dims-text-sm);
    line-height: 1.5;
    color: var(--dims-ink-muted);
  }

  .reset-warning {
    margin: 0;
    width: 100%;
    padding: var(--dims-space-1) 12px;
    border: 1px solid color-mix(in srgb, var(--dims-learning) 30%, var(--dims-border));
    border-radius: var(--dims-radius);
    background: var(--dims-surface-warning);
    color: var(--dims-learning);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .reset-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    width: 100%;
    margin-top: var(--dims-space-1);
    flex-wrap: wrap;
  }

  .reset-footer-right {
    display: flex;
    gap: var(--dims-space-1);
    margin-left: auto;
  }

  @media (max-width: 767px) {
    .settings-card {
      padding: var(--dims-space-2);
    }

    .secondary-link {
      min-height: var(--dims-field-h);
    }

    .device-summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .device-table-head {
      display: none;
    }

    .device-list {
      border: 0;
      border-top: 1px solid var(--dims-line);
      border-radius: 0;
    }

    .device-row {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas:
        'title action'
        'sync action';
      row-gap: 2px;
      padding: 10px 0;
    }

    .device-title {
      grid-area: title;
    }

    .device-sync {
      grid-area: sync;
    }

    .device-action {
      grid-area: action;
    }

    .reset-dialog {
      padding: var(--dims-space-3);
    }

    .reset-footer {
      align-items: stretch;
    }

    .reset-footer > :global(.btn) {
      width: 100%;
    }

    .reset-footer-right {
      width: 100%;
      margin-left: 0;
    }

    .reset-footer-right :global(.btn) {
      flex: 1;
    }
  }

  :global(html[data-device='phone']) .settings-card {
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .secondary-link {
    min-height: var(--dims-field-h);
  }

  :global(html[data-device='phone']) .device-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  :global(html[data-device='phone']) .device-table-head {
    display: none;
  }

  :global(html[data-device='phone']) .device-list {
    border: 0;
    border-top: 1px solid var(--dims-line);
    border-radius: 0;
  }

  :global(html[data-device='phone']) .device-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'title action'
      'sync action';
    row-gap: 2px;
    padding: 10px 0;
  }

  :global(html[data-device='phone']) .device-title {
    grid-area: title;
  }

  :global(html[data-device='phone']) .device-sync {
    grid-area: sync;
  }

  :global(html[data-device='phone']) .device-action {
    grid-area: action;
  }

  :global(html[data-device='phone']) .reset-dialog {
    padding: var(--dims-space-3);
  }

  :global(html[data-device='phone']) .reset-footer {
    align-items: stretch;
  }

  :global(html[data-device='phone']) .reset-footer > :global(.btn) {
    width: 100%;
  }

  :global(html[data-device='phone']) .reset-footer-right {
    width: 100%;
    margin-left: 0;
  }

  :global(html[data-device='phone']) .reset-footer-right :global(.btn) {
    flex: 1;
  }
</style>
