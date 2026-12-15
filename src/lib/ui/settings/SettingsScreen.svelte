<script lang="ts">
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import { dialogFocus } from '../components/dialog-focus.js';
  import StatusPill from '../components/StatusPill.svelte';
  import TextField from '../components/TextField.svelte';
  import { MEDIA_CACHE_LIMIT_BYTES } from '#lib/client/index.js';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';
  import { createHttpLoginTransport } from '../auth.js';
  import { formatDateTime } from '../format.js';
  import { finishLogout } from './actions.js';
  import type { DeviceItem } from './api.js';
  import {
    LEECH_ACTIONS,
    RETENTION_LEVELS,
    SETTINGS_TABS,
    THEME_OPTIONS,
    TIMEZONE_SUGGESTIONS,
    buildSettingsPatch,
    defaultSettingsForm,
    formatBytes,
    formatClockOffset,
    mergeSettingsForm,
    persistedStorageLabel,
    settingsFormFromRow,
    settingsFormsEqual,
    shortSha,
    storageUsageLabel,
    validateSettingsForm,
    type SettingsFieldKey,
    type SettingsForm,
    type SettingsTab,
    type ThemePreference
  } from './model.js';
  import { SettingsState } from './state.svelte.js';
  import McpTokensSection from './McpTokensSection.svelte';

  let { tab, ontabchange }: { tab: SettingsTab; ontabchange: (tab: SettingsTab) => void } =
    $props();

  const settingsState = new SettingsState();
  let form = $state<SettingsForm>(defaultSettingsForm());
  let baseline = $state<SettingsForm>(defaultSettingsForm());
  let baselineLoaded = $state(false);
  let fieldErrors = $state<Partial<Record<SettingsFieldKey, string>>>({});
  let showSkeleton = $state(false);
  let saving = $state(false);

  let logoutOpen = $state(false);
  let logoutBusy = $state(false);
  let resetOpen = $state(false);
  let resetBusy = $state(false);
  let resetSyncing = $state(false);
  let resetError = $state('');
  let revokeTarget = $state<DeviceItem | null>(null);
  let revokeBusy = $state(false);
  let logoutWarningSnapshot = '0:0';
  let resetPendingSnapshot = $state({ changes: 0, media: 0 });
  let tabList: HTMLDivElement | undefined = $state();
  let pendingFocusTab = $state<SettingsTab | null>(null);

  const isDirty = $derived(!settingsFormsEqual(form, baseline));
  const warnings = $derived(validateSettingsForm(form).warnings);
  const hasPendingReset = $derived(
    resetOpen && (resetPendingSnapshot.changes > 0 || resetPendingSnapshot.media > 0)
  );
  const resetPendingDescription =
    '이 기기의 로컬 데이터와 로그인 정보가 삭제됩니다. 아직 서버로 전송되지 않은 변경 사항이 남아 있어 먼저 동기화하는 것을 권장합니다.';
  const needsLogoutWarning = $derived(
    settingsState.pendingChanges > 0 || settingsState.pendingMedia > 0
  );
  const hours = Array.from({ length: 24 }, (_, hour) => hour);

  $effect(() => {
    const row = settingsState.row;
    if (!row) return;
    const incoming = settingsFormFromRow(row);
    if (!baselineLoaded) {
      form = incoming;
      baseline = incoming;
      baselineLoaded = true;
      fieldErrors = validateSettingsForm(incoming).errors;
      return;
    }
    if (settingsFormsEqual(incoming, baseline)) return;
    const wasDirty = !settingsFormsEqual(form, baseline);
    form = mergeSettingsForm(form, baseline, incoming);
    baseline = incoming;
    if (!wasDirty) fieldErrors = validateSettingsForm(form).errors;
  });

  $effect(() => {
    if (tab !== 'devices') return;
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

  $effect(() => {
    if (!tabList) return;
    const active = tabList.querySelector<HTMLButtonElement>(`#settings-tab-${tab}`);
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  $effect(() => {
    const target = pendingFocusTab;
    if (!target || tab !== target) return;
    const button = tabList?.querySelector<HTMLButtonElement>(`#settings-tab-${target}`);
    if (!button) return;
    button.focus();
    if (typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    pendingFocusTab = null;
  });

  onMount(() => {
    app.init();
    const timer = window.setTimeout(() => (showSkeleton = true), 300);
    settingsState.start();
    return () => {
      window.clearTimeout(timer);
      settingsState.stop();
    };
  });

  async function saveGeneral(): Promise<void> {
    if (!settingsState.row || saving) return;
    const validation = validateSettingsForm(form);
    fieldErrors = validation.errors;
    if (Object.keys(validation.errors).length > 0) {
      app.toast('입력값을 확인하세요.');
      return;
    }
    const patch = buildSettingsPatch(baseline, form);
    if (Object.keys(patch).length === 0) {
      app.toast('변경된 설정이 없습니다.');
      return;
    }
    saving = true;
    try {
      const saved = await settingsState.saveSettings(patch);
      if (saved) {
        const next = settingsFormFromRow(saved);
        form = next;
        baseline = next;
        baselineLoaded = true;
      }
      app.toast('설정을 저장했습니다.');
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '설정을 저장하지 못했습니다.');
    } finally {
      saving = false;
    }
  }

  async function changeTheme(theme: ThemePreference): Promise<void> {
    try {
      await settingsState.setTheme(theme);
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '테마를 변경하지 못했습니다.');
    }
  }

  function reportSyncResult(result: Awaited<ReturnType<SettingsState['syncNow']>>): void {
    if (result.state === 'idle') app.toast('동기화했습니다.');
    else if (result.state === 'offline' || !app.online) app.toast('오프라인 상태입니다.');
    else if (result.state === 'auth_required') app.toast('다시 로그인이 필요합니다.');
    else if (result.state === 'device_revoked') app.toast('이 기기는 폐기되었습니다.');
    else if (result.state === 'upgrade_required') app.toast('앱 업데이트가 필요합니다.');
    else if (result.state === 'device_changed') app.toast('기기 변경 확인이 필요합니다.');
    else app.toast('동기화하지 못했습니다.');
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

  function pendingSignature(pending: { changes: number; media: number }): string {
    return `${pending.changes}:${pending.media}`;
  }

  async function openLogout(): Promise<void> {
    try {
      const pending = await settingsState.refreshPending();
      logoutWarningSnapshot = pendingSignature(pending);
      logoutOpen = true;
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '로그아웃 확인을 열지 못했습니다.');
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

  async function confirmLogout(): Promise<void> {
    if (logoutBusy) return;
    logoutBusy = true;
    try {
      const pending = await settingsState.refreshPending();
      const signature = pendingSignature(pending);
      if ((pending.changes > 0 || pending.media > 0) && signature !== logoutWarningSnapshot) {
        logoutWarningSnapshot = signature;
        return;
      }
      const transport = createHttpLoginTransport();
      await finishLogout({
        db: getRuntime().db,
        online: app.online,
        logout: () => transport.logout(),
        stop: () => getRuntime().stop(),
        navigate: (path) => window.location.assign(path)
      });
    } catch (cause) {
      logoutOpen = false;
      app.toast(cause instanceof Error ? cause.message : '로그아웃하지 못했습니다.');
    } finally {
      logoutBusy = false;
    }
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

  function onTabKeydown(event: KeyboardEvent, index: number): void {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % SETTINGS_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = SETTINGS_TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex];
    if (!nextTab) return;
    pendingFocusTab = nextTab.id;
    ontabchange(nextTab.id);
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

<svelte:head>
  <title>설정 · Dims</title>
</svelte:head>

<div class="dims-page settings-page">
  <header class="head">
    <h1>설정</h1>
  </header>

  <div class="tabs" role="tablist" aria-label="설정 섹션" bind:this={tabList}>
    {#each SETTINGS_TABS as item, index (item.id)}
      <button
        type="button"
        role="tab"
        id={`settings-tab-${item.id}`}
        aria-selected={tab === item.id}
        aria-controls="settings-panel"
        tabindex={tab === item.id ? 0 : -1}
        class:active={tab === item.id}
        onclick={() => ontabchange(item.id)}
        onkeydown={(event) => onTabKeydown(event, index)}
      >
        {item.label}
      </button>
    {/each}
  </div>

  <div id="settings-panel" class="panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`}>
    {#if settingsState.legacyValuesAdjusted && settingsState.row}
      <div class="legacy-notice">
        <AlertBanner tone="warning" title="일부 값이 허용 범위를 벗어남">
          저장 전에 직접 고쳐 주세요. 이 화면에서 테마를 바꾸거나 다른 화면에서 설정을 바꿀 때에도
          허용 범위를 벗어난 값은 범위 안으로 조정되어 전송됩니다.
        </AlertBanner>
      </div>
    {/if}
    {#if showSkeleton && settingsState.loading && !settingsState.loadedAt}
      <div class="skeleton-block skeleton" aria-hidden="true"></div>
    {:else if settingsState.error && !settingsState.row}
      <AlertBanner tone="alert" title="설정을 불러오지 못했습니다">
        {settingsState.error}
      </AlertBanner>
    {:else if tab === 'general'}
      {#if settingsState.row}
        <form
          class="settings-form"
          onsubmit={(event) => {
            event.preventDefault();
            void saveGeneral();
          }}
        >
          <section class="card settings-card">
            <div class="section-intro">
              <h2>학습 및 FSRS 스케줄러</h2>
              <p class="muted small">복습 빈도와 하루 학습량을 조정합니다.</p>
            </div>

            <div class="setting-row">
              <div class="row-desc">
                <strong id="frequency-label">복습 빈도</strong>
                <p
                  class="muted small"
                  title="기억률이 높을수록 같은 카드를 더 자주 복습합니다. 내부 목표 기억률로 저장됩니다."
                >
                  카드를 얼마나 자주 다시 볼지 3단계로 조절합니다.
                </p>
              </div>
              <div class="row-control">
                <div class="segmented" role="radiogroup" aria-labelledby="frequency-label">
                  {#each RETENTION_LEVELS as level (level.id)}
                    <label class="segment" title={level.hint}>
                      <input
                        type="radio"
                        name="frequency"
                        value={level.id}
                        bind:group={form.frequency}
                      />
                      <span>{level.label}</span>
                    </label>
                  {/each}
                </div>
              </div>
            </div>
            {#if fieldErrors.frequency}
              <p class="field-error" role="alert">{fieldErrors.frequency}</p>
            {/if}

            <div class="setting-row">
              <div class="row-desc">
                <strong>일일 학습 한도</strong>
                <p class="muted small">하루에 출제할 신규 및 복습 카드 상한입니다.</p>
              </div>
              <div class="row-control limit-control">
                <label class="inline-field" title="하루에 새로 학습할 카드 수">
                  <span>신규</span>
                  <input
                    type="text"
                    inputmode="numeric"
                    aria-label="일일 신규 한도"
                    bind:value={form.newPerDay}
                    aria-invalid={fieldErrors.newPerDay ? 'true' : undefined}
                    aria-describedby={fieldErrors.newPerDay ? 'new-per-day-error' : undefined}
                  />
                </label>
                <label class="inline-field" title="하루에 복습할 카드 수">
                  <span>복습</span>
                  <input
                    type="text"
                    inputmode="numeric"
                    aria-label="일일 복습 한도"
                    bind:value={form.reviewsPerDay}
                    aria-invalid={fieldErrors.reviewsPerDay ? 'true' : undefined}
                    aria-describedby={fieldErrors.reviewsPerDay
                      ? 'reviews-per-day-error'
                      : undefined}
                  />
                </label>
              </div>
            </div>
            {#if fieldErrors.newPerDay}
              <p class="field-error" id="new-per-day-error" role="alert">{fieldErrors.newPerDay}</p>
            {/if}
            {#if fieldErrors.reviewsPerDay}
              <p class="field-error" id="reviews-per-day-error" role="alert">
                {fieldErrors.reviewsPerDay}
              </p>
            {/if}

            <details class="advanced">
              <summary>
                <span class="advanced-heading">
                  <strong>고급 학습 설정</strong>
                  <span class="muted small">
                    학습 · 재학습 단계 · 최대 간격 · Fuzz · 형제 매장 · 거머리 · MCP 초안
                  </span>
                </span>
                <span class="advanced-toggle muted small">
                  <span class="when-closed">펼치기</span>
                  <span class="when-open">접기</span>
                </span>
              </summary>
              <div class="advanced-body">
                {#if warnings.length > 0}
                  <AlertBanner tone="warning" title="학습 단계 확인">
                    <ul class="error-list">
                      {#each warnings as warning (warning)}
                        <li>{warning}</li>
                      {/each}
                    </ul>
                  </AlertBanner>
                {/if}
                <div class="grid-2">
                  <TextField
                    label="학습 단계"
                    bind:value={form.learningSteps}
                    error={fieldErrors.learningSteps}
                    hint="예: 1m 10m"
                  />
                  <TextField
                    label="재학습 단계"
                    bind:value={form.relearningSteps}
                    error={fieldErrors.relearningSteps}
                    hint="예: 10m"
                  />
                  <TextField
                    label="최대 간격(일)"
                    inputmode="numeric"
                    bind:value={form.maximumInterval}
                    error={fieldErrors.maximumInterval}
                  />
                  <TextField
                    label="거머리 임계값"
                    inputmode="numeric"
                    bind:value={form.leechThreshold}
                    error={fieldErrors.leechThreshold}
                    hint="실패 누적 횟수"
                  />
                  <label class="select-field">
                    <span>거머리 동작</span>
                    <select bind:value={form.leechAction}>
                      {#each LEECH_ACTIONS as action (action.id)}
                        <option value={action.id}>{action.label}</option>
                      {/each}
                    </select>
                  </label>
                </div>
                <div class="checks">
                  <label class="check">
                    <input type="checkbox" bind:checked={form.enableFuzz} />
                    <span>간격 흩뜨리기(Fuzz)</span>
                  </label>
                  <label class="check">
                    <input type="checkbox" bind:checked={form.burySiblings} />
                    <span>형제 카드 자동 매장</span>
                  </label>
                  <label class="check">
                    <input type="checkbox" bind:checked={form.mcpNotesAsDraft} />
                    <span>MCP로 만든 노트를 초안(draft)으로 두기</span>
                  </label>
                </div>
              </div>
            </details>
          </section>

          <section class="card settings-card">
            <div class="section-intro">
              <h2>일반 · 테마 · 계정</h2>
              <p class="muted small">시간대, 화면 테마, 로그아웃을 설정합니다.</p>
            </div>

            <div class="setting-row">
              <div class="row-desc">
                <strong>시간대 · 하루 시작 시각</strong>
                <p class="muted small">변경 시 학습 날짜 경계가 즉시 반영됩니다.</p>
              </div>
              <div class="row-control timezone-control">
                <input
                  class="compact-input timezone-input"
                  aria-label="시간대"
                  title="IANA 시간대 이름 (예: UTC)"
                  bind:value={form.timezone}
                  list="settings-timezones"
                  aria-invalid={fieldErrors.timezone ? 'true' : undefined}
                  aria-describedby={fieldErrors.timezone ? 'timezone-error' : undefined}
                />
                <select
                  class="compact-select"
                  aria-label="하루 시작 시각"
                  title="하루 시작 시각"
                  bind:value={form.dayStartHour}
                >
                  {#each hours as hour (hour)}
                    <option value={hour}>
                      {hour === 0
                        ? '오전 12시'
                        : hour < 12
                          ? `오전 ${hour}시`
                          : hour === 12
                            ? '오후 12시'
                            : `오후 ${hour - 12}시`} 시작
                    </option>
                  {/each}
                </select>
                <datalist id="settings-timezones">
                  {#each TIMEZONE_SUGGESTIONS as zone (zone)}
                    <option value={zone}></option>
                  {/each}
                </datalist>
              </div>
            </div>
            {#if fieldErrors.timezone}
              <p class="field-error" id="timezone-error" role="alert">{fieldErrors.timezone}</p>
            {/if}
            {#if fieldErrors.dayStartHour}
              <p class="field-error" role="alert">{fieldErrors.dayStartHour}</p>
            {/if}

            <div class="setting-row">
              <div class="row-desc">
                <strong id="theme-label">화면 테마</strong>
                <p class="muted small">시스템 설정을 따르거나 수동으로 전환합니다.</p>
              </div>
              <div class="row-control">
                <div class="segmented" role="radiogroup" aria-labelledby="theme-label">
                  {#each THEME_OPTIONS as option (option.id)}
                    <label class="segment">
                      <input
                        type="radio"
                        name="theme"
                        value={option.id}
                        checked={app.theme === option.id}
                        onchange={() => void changeTheme(option.id)}
                      />
                      <span>{option.label}</span>
                    </label>
                  {/each}
                </div>
              </div>
            </div>

            <div class="setting-row">
              <div class="row-desc">
                <strong>세션 종료</strong>
                <p class="muted small">미전송 변경 사항이 있으면 확인창을 표시합니다.</p>
              </div>
              <div class="row-control">
                <Button variant="reject" onclick={() => void openLogout()}>로그아웃</Button>
              </div>
            </div>
          </section>

          <div class="actions">
            <Button type="submit" variant="primary" loading={saving}>저장</Button>
            {#if isDirty}
              <span class="muted small">저장하지 않은 변경이 있습니다.</span>
            {/if}
          </div>
        </form>
      {/if}
    {:else if tab === 'types'}
      <section class="card placeholder-card">
        <h2>노트 유형</h2>
        <p class="muted">기본·사용자 정의 노트 유형, 필드와 카드 템플릿을 관리합니다.</p>
        <div>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- P09 owned by t3p -->
          <a class="link-button" href="/note-types">노트 유형 관리로 이동</a>
        </div>
      </section>
    {:else if tab === 'devices'}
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
                {formatBytes(settingsState.mediaCacheBytes)} / {formatBytes(
                  MEDIA_CACHE_LIMIT_BYTES
                )}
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
              로컬 사본 건수가 서버와 다릅니다. 문제가 이어지면 아래에서 이 기기를 초기화해 서버
              상태와 다시 맞추세요.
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
                        variant="reject"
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
    {:else if tab === 'tokens'}
      <McpTokensSection />
    {:else if tab === 'data'}
      <div class="stack">
        {#if !app.online}
          <section class="card placeholder-card">
            <div class="section-head">
              <h2>데이터·백업</h2>
              <StatusPill label="M4~M6" />
            </div>
            <p class="offline-note">인터넷 연결 시 표시</p>
            <p class="muted small">CSV/TSV 임포트는 인터넷 연결 시 사용할 수 있습니다.</p>
          </section>
        {:else}
          <section class="card">
            <div class="section-head">
              <h2>CSV/TSV 임포트</h2>
              <StatusPill label="M4" tone="active" />
            </div>
            <p class="muted">
              CSV/TSV 파일의 노트를 노트 유형·덱·열 매핑에 맞춰 가져옵니다. 미리보기 후 실행합니다.
            </p>
            <div>
              <a class="link-button" href={resolve('/(online)/import')}>CSV/TSV 임포트</a>
            </div>
          </section>
          <section class="card placeholder-card">
            <div class="section-head">
              <h2>백업·내보내기</h2>
              <StatusPill label="M4~M6" />
            </div>
            <p class="offline-note">백업·내보내기는 M4~M6 단계에서 제공됩니다.</p>
          </section>
        {/if}
      </div>
    {/if}
  </div>
</div>

<ConfirmDialog
  open={logoutOpen}
  title="로그아웃"
  description="로그아웃하면 이 기기의 로컬 사본이 삭제되고 로그인 화면으로 이동합니다."
  confirmLabel="로그아웃"
  tone="danger"
  busy={logoutBusy}
  onconfirm={confirmLogout}
  oncancel={() => (logoutOpen = false)}
>
  {#if needsLogoutWarning}
    <AlertBanner tone="warning" title="먼저 동기화하세요">
      미전송 변경 {settingsState.pendingChanges}건 · 미전송 미디어 {settingsState.pendingMedia}개가
      남아 있습니다. 지금 로그아웃하면 이 변경은 전송되지 않습니다.
    </AlertBanner>
  {/if}
</ConfirmDialog>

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
  .settings-page {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tabs {
    display: flex;
    gap: var(--dims-space-3);
    overflow-x: auto;
    padding: 0;
    white-space: nowrap;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: thin;
    border-bottom: 1px solid var(--dims-line);
  }

  .tabs button {
    flex: 0 0 auto;
    min-height: 39px;
    padding: 0 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-md);
    font-weight: 600;
  }

  .tabs button:hover {
    color: var(--dims-ink);
  }

  .tabs button.active {
    color: var(--dims-ink);
    border-bottom-color: var(--dims-ink);
    font-weight: 700;
  }

  .panel {
    min-width: 0;
  }

  .legacy-notice {
    margin-bottom: var(--dims-space-2);
  }

  .card {
    background: var(--dims-paper);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    padding: var(--dims-space-2);
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .settings-card {
    padding: var(--dims-space-3);
    gap: var(--dims-space-2);
    border-color: var(--dims-line);
  }

  .settings-form {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .section-intro {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .section-intro h2 {
    font-size: var(--dims-text-md);
    font-weight: 650;
    line-height: 1.4;
  }

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: var(--dims-space-2) 0;
    border-top: 1px solid var(--dims-line);
    flex-wrap: wrap;
  }

  .section-intro + .setting-row {
    border-top: 0;
    padding-top: var(--dims-space-1);
  }

  .row-desc {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 200px;
    min-width: 0;
  }

  .row-desc strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .row-desc p {
    line-height: 1.45;
  }

  .row-control {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
    flex-wrap: wrap;
  }

  .segmented {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
  }

  .segment {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 52px;
    min-height: 28px;
    padding: 0 12px;
    border-radius: var(--dims-radius-sm);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }

  .segment input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .segment span {
    position: relative;
    z-index: 1;
    pointer-events: none;
  }

  .segment:has(input:checked) {
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-weight: 650;
    box-shadow: var(--dims-shadow-control);
  }

  .segment:has(input:focus-visible) {
    outline: var(--dims-focus-ring) solid var(--dims-focus);
    outline-offset: var(--dims-focus-offset);
  }

  .limit-control {
    gap: var(--dims-space-2);
  }

  .inline-field {
    display: inline-flex;
    align-items: center;
    gap: var(--dims-space-1);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    white-space: nowrap;
  }

  .inline-field input,
  .compact-input,
  .compact-select {
    min-height: 38px;
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  .inline-field input {
    width: 80px;
  }

  .timezone-control {
    gap: var(--dims-space-1);
  }

  .timezone-input {
    width: 140px;
  }

  .compact-select {
    width: 124px;
  }

  .field-error {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-danger);
  }

  .advanced {
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
  }

  .advanced > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: 12px;
    cursor: pointer;
    list-style: none;
  }

  .advanced > summary::-webkit-details-marker {
    display: none;
  }

  .advanced-heading {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .advanced-heading strong {
    font-size: var(--dims-text-sm);
    font-weight: 650;
  }

  .advanced-toggle {
    flex: 0 0 auto;
  }

  .advanced:not([open]) .when-open {
    display: none;
  }

  .advanced[open] .when-closed {
    display: none;
  }

  .advanced-body {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
    margin: 0 12px 12px;
    padding-top: var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
  }

  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--dims-space-2);
  }

  .select-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
  }

  .select-field > span {
    font-size: var(--dims-text-xs);
    font-weight: 600;
    color: var(--dims-ink-muted);
  }

  select {
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: var(--dims-field-h);
    padding: 0 12px;
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    font-size: var(--dims-text-md);
  }

  .compact-select {
    min-height: 38px;
    font-size: var(--dims-text-sm);
  }

  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-2);
  }

  .check {
    display: flex;
    align-items: flex-start;
    gap: var(--dims-space-1);
    font-size: var(--dims-text-sm);
  }

  .check input {
    margin-top: 3px;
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
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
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
    padding-top: var(--dims-space-2);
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
    border-radius: var(--dims-radius) var(--dims-radius) 0 0;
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
    border-radius: var(--dims-radius);
  }

  .device-table-head + .device-list {
    border-top: 0;
    border-radius: 0 0 var(--dims-radius) var(--dims-radius);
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

  .placeholder-card {
    min-height: 160px;
    justify-content: flex-start;
  }

  .offline-note {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .link-button {
    display: inline-flex;
    align-items: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border-radius: var(--dims-radius);
    background: var(--dims-ink);
    color: var(--dims-on-primary);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .skeleton-block {
    min-height: 240px;
  }

  .modal-overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: var(--dims-space-2);
    background: var(--dims-scrim);
  }

  .reset-dialog {
    width: min(480px, 100%);
    max-height: min(85vh, 680px);
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--dims-space-2);
    padding: var(--dims-space-4);
    background: var(--dims-paper);
    border-radius: var(--dims-radius);
    box-shadow: var(--dims-shadow-popover);
  }

  .reset-dialog h2 {
    margin: 0;
    font-size: var(--dims-text-lg);
    line-height: 1.3;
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
    .tabs {
      gap: var(--dims-space-1);
    }

    .tabs button {
      min-height: 35px;
      padding-bottom: var(--dims-space-1);
      font-size: var(--dims-text-xs);
    }

    .settings-card {
      padding: var(--dims-space-2);
    }

    .grid-2 {
      grid-template-columns: 1fr;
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
</style>
