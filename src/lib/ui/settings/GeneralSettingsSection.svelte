<script lang="ts">
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Radio from '../components/Radio.svelte';
  import Select from '../components/Select.svelte';
  import Switch from '../components/Switch.svelte';
  import { app } from '../state/app.svelte.js';
  import { getRuntime } from '../runtime.js';
  import { createHttpLoginTransport } from '../auth.js';
  import { finishLogout } from './actions.js';
  import {
    LEECH_ACTIONS,
    RETENTION_LEVELS,
    THEME_OPTIONS,
    TIMEZONE_SUGGESTIONS,
    buildSettingsPatch,
    defaultSettingsForm,
    mergeSettingsForm,
    pendingSnapshotSignature,
    settingsFormFromRow,
    settingsFormsEqual,
    validateSettingsForm,
    type SettingsFieldKey,
    type SettingsForm,
    type ThemePreference
  } from './model.js';
  import type { SettingsState } from './state.svelte.js';

  let { settingsState, active }: { settingsState: SettingsState; active: boolean } = $props();

  let form = $state<SettingsForm>(defaultSettingsForm());
  let baseline = $state<SettingsForm>(defaultSettingsForm());
  let baselineLoaded = $state(false);
  let fieldErrors = $state<Partial<Record<SettingsFieldKey, string>>>({});
  let saving = $state(false);

  let logoutOpen = $state(false);
  let logoutBusy = $state(false);
  let logoutWarningSnapshot = '0:0';

  const isDirty = $derived(!settingsFormsEqual(form, baseline));
  const warnings = $derived(validateSettingsForm(form).warnings);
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

  async function openLogout(): Promise<void> {
    try {
      const pending = await settingsState.refreshPending();
      logoutWarningSnapshot = pendingSnapshotSignature(pending);
      logoutOpen = true;
    } catch (cause) {
      app.toast(cause instanceof Error ? cause.message : '로그아웃 확인을 열지 못했습니다.');
    }
  }

  async function confirmLogout(): Promise<void> {
    if (logoutBusy) return;
    logoutBusy = true;
    try {
      const pending = await settingsState.refreshPending();
      const signature = pendingSnapshotSignature(pending);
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
</script>

{#if active}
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
                  <Radio
                    variant="overlay"
                    class="segment-radio"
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
                aria-describedby={fieldErrors.reviewsPerDay ? 'reviews-per-day-error' : undefined}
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
            <div class="advanced-grid">
              <div class="compact-box steps-box">
                <div class="compact-desc">
                  <span class="compact-label">학습 · 재학습 단계</span>
                  <span class="compact-hint muted" title="예: 1m 10m / 10m">
                    1일 이상 입력 시 경고 표시
                  </span>
                </div>
                <div class="steps-control">
                  <input
                    class="box-input steps-input"
                    type="text"
                    aria-label="학습 단계"
                    title="학습 단계 (예: 1m 10m)"
                    placeholder="1m 10m"
                    bind:value={form.learningSteps}
                    aria-invalid={fieldErrors.learningSteps ? 'true' : undefined}
                  />
                  <span class="steps-sep" aria-hidden="true">/</span>
                  <input
                    class="box-input steps-input"
                    type="text"
                    aria-label="재학습 단계"
                    title="재학습 단계 (예: 10m)"
                    placeholder="10m"
                    bind:value={form.relearningSteps}
                    aria-invalid={fieldErrors.relearningSteps ? 'true' : undefined}
                  />
                </div>
              </div>

              <label class="compact-box switch-box" title="형제 카드 자동 매장">
                <span class="compact-desc">
                  <span class="compact-label">형제 카드 매장</span>
                  <span class="compact-hint muted">같은 노트의 다른 카드를 다음 날로</span>
                </span>
                <Switch bind:checked={form.burySiblings} aria-label="형제 카드 자동 매장" />
              </label>

              <label class="compact-box" title="최대 복습 간격(일)">
                <span class="compact-desc">
                  <span class="compact-label">최대 복습 간격</span>
                  <span class="compact-hint muted">복습 주기 상한 일수</span>
                </span>
                <span class="suffix-input">
                  <input
                    class="box-input number-input"
                    type="text"
                    inputmode="numeric"
                    aria-label="최대 간격(일)"
                    bind:value={form.maximumInterval}
                    aria-invalid={fieldErrors.maximumInterval ? 'true' : undefined}
                  />
                  <span class="input-suffix" aria-hidden="true">일</span>
                </span>
              </label>

              <div class="compact-box leech-box">
                <div class="compact-desc">
                  <span class="compact-label">거머리 임계값 · 동작</span>
                  <span class="compact-hint muted">반복 오답 카드 처리 기준</span>
                </div>
                <div class="leech-control">
                  <input
                    class="box-input number-input"
                    type="text"
                    inputmode="numeric"
                    aria-label="거머리 임계값"
                    title="거머리 임계값 (실패 누적 횟수)"
                    bind:value={form.leechThreshold}
                    aria-invalid={fieldErrors.leechThreshold ? 'true' : undefined}
                  />
                  <Select
                    size="compact"
                    class="leech-select"
                    aria-label="거머리 동작"
                    title="거머리 동작"
                    bind:value={form.leechAction}
                  >
                    {#each LEECH_ACTIONS as action (action.id)}
                      <option value={action.id}>{action.label}</option>
                    {/each}
                  </Select>
                </div>
              </div>

              <label class="compact-box switch-box" title="간격 흩뜨리기(Fuzz)">
                <span class="compact-desc">
                  <span class="compact-label">Fuzz (간격 분산)</span>
                  <span class="compact-hint muted">같은 날 쌓임을 방지합니다</span>
                </span>
                <Switch bind:checked={form.enableFuzz} aria-label="간격 흩뜨리기(Fuzz)" />
              </label>

              <label class="compact-box switch-box" title="MCP로 만든 노트를 초안(draft)으로 두기">
                <span class="compact-desc">
                  <span class="compact-label">MCP 초안 기본값</span>
                  <span class="compact-hint muted">AI가 추가한 노트의 초기 상태</span>
                </span>
                <Switch
                  bind:checked={form.mcpNotesAsDraft}
                  aria-label="MCP로 만든 노트를 초안(draft)으로 두기"
                />
              </label>
            </div>
            {#if fieldErrors.learningSteps || fieldErrors.relearningSteps || fieldErrors.maximumInterval || fieldErrors.leechThreshold}
              <div class="advanced-errors">
                {#if fieldErrors.learningSteps}
                  <p class="field-error" role="alert">{fieldErrors.learningSteps}</p>
                {/if}
                {#if fieldErrors.relearningSteps}
                  <p class="field-error" role="alert">{fieldErrors.relearningSteps}</p>
                {/if}
                {#if fieldErrors.maximumInterval}
                  <p class="field-error" role="alert">{fieldErrors.maximumInterval}</p>
                {/if}
                {#if fieldErrors.leechThreshold}
                  <p class="field-error" role="alert">{fieldErrors.leechThreshold}</p>
                {/if}
              </div>
            {/if}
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
            <Select
              size="standard"
              class="daystart-select"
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
            </Select>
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
                  <Radio
                    variant="overlay"
                    class="segment-radio"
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
            <Button variant="soft-danger" onclick={() => void openLogout()}>로그아웃</Button>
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
{/if}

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
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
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
    font-size: var(--dims-text-14);
    font-weight: 650;
    line-height: var(--dims-leading-normal);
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

  .segment :global(.segment-radio) {
    border-radius: var(--dims-radius-sm);
  }

  .segment span {
    position: relative;
    z-index: 1;
    pointer-events: none;
  }

  .segment:has(:global(.radio-input:checked)) {
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-weight: 650;
    box-shadow: var(--dims-shadow-control);
  }

  .segment:has(:global(.radio-input:focus-visible)) {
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
  .compact-input {
    height: var(--dims-field-inline-h);
    min-height: var(--dims-field-inline-h);
    padding: 0 var(--dims-field-pad-x);
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-medium);
    line-height: var(--dims-leading-normal);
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

  .timezone-control :global(.daystart-select) {
    width: 124px;
  }

  .field-error {
    margin: 0;
    font-size: var(--dims-text-xs);
    color: var(--dims-danger);
  }

  .advanced {
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
  }

  .advanced > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: 13px 17px;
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
    font-size: var(--dims-text-14);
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
    gap: 12px;
    margin: 0;
    padding: 0 17px 16px;
  }

  .advanced-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 16px;
  }

  .compact-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 56px;
    padding: 9px 12px 9px 13px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    min-width: 0;
  }

  .switch-box {
    cursor: pointer;
  }

  .compact-desc {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1 1 auto;
    min-width: 0;
  }

  .compact-label {
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    line-height: 1.45;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .compact-hint {
    font-size: 11px;
    line-height: 1.4;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .steps-control {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }

  .box-input {
    height: 30px;
    min-height: 30px;
    padding: 0 9px;
    border: 1px solid var(--dims-border-control);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font: inherit;
    font-size: var(--dims-text-xs);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.45;
  }

  .box-input[aria-invalid='true'] {
    border-color: var(--dims-danger);
  }

  .steps-input {
    width: 66px;
    text-align: center;
  }

  .steps-sep {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
  }

  .suffix-input {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
  }

  .number-input {
    width: 44px;
    padding: 0 6px;
    text-align: right;
  }

  .suffix-input .number-input {
    width: 62px;
    padding-right: 18px;
  }

  .input-suffix {
    position: absolute;
    right: 8px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    pointer-events: none;
  }

  .leech-control {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 1 auto;
    min-width: 0;
  }

  .leech-control .number-input {
    flex: 0 0 44px;
  }

  .leech-control :global(.leech-select) {
    width: 132px;
    min-width: 0;
    flex: 0 1 132px;
  }

  .advanced-errors {
    display: flex;
    flex-direction: column;
    gap: 4px;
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

  .error-list {
    margin: 0;
    padding-left: 18px;
  }

  @media (max-width: 767px) {
    .settings-card {
      padding: var(--dims-space-2);
    }

    .advanced-grid {
      grid-template-columns: 1fr;
    }
  }

  :global(html[data-device='phone']) .settings-card {
    padding: var(--dims-space-2);
  }

  :global(html[data-device='phone']) .advanced-grid {
    grid-template-columns: 1fr;
  }
</style>
