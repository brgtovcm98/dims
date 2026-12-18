<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import { app } from '../state/app.svelte.js';
  import { formatDateTime } from '../format.js';
  import { backupWarningKind, backupWarningMessage } from '../pwa.js';
  import { formatBytes } from './model.js';
  import { createHttpOpsApi, type OpsStatus } from './ops-api.js';

  const api = createHttpOpsApi();

  let status = $state<OpsStatus | null>(null);
  let loading = $state(false);
  let loaded = $state(false);
  let error = $state('');
  let authRequired = $state(false);
  let showSkeleton = $state(false);
  let now = $state(Date.now());
  let request = 0;

  const warningKind = $derived(status ? backupWarningKind(status.last_backup_at, now) : null);

  $effect(() => {
    if (!app.online) {
      clearOffline();
      return;
    }
    if (!loading && !loaded && !error) void load();
  });

  onMount(() => {
    const skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    const clockTimer = window.setInterval(() => (now = Date.now()), 60_000);
    return () => {
      window.clearTimeout(skeletonTimer);
      window.clearInterval(clockTimer);
    };
  });

  function clearOffline(): void {
    request += 1;
    status = null;
    loading = false;
    loaded = false;
    error = '';
    authRequired = false;
  }

  async function load(): Promise<void> {
    if (!app.online) return;
    const current = ++request;
    loading = true;
    error = '';
    authRequired = false;
    const outcome = await api.status();
    if (current !== request) return;
    loading = false;
    if (outcome.ok) {
      status = outcome.data;
      loaded = true;
      error = '';
      now = Date.now();
    } else {
      error = outcome.message;
      authRequired = outcome.authRequired;
      loaded = false;
    }
  }

  function goLogin(): void {
    void goto(resolve('/login'));
  }
</script>

{#if !app.online}
  <section class="card placeholder-card">
    <div class="section-head">
      <h2>데이터·백업</h2>
    </div>
    <p class="offline-note">인터넷 연결 시 표시</p>
    <p class="muted small">CSV/TSV 임포트는 인터넷 연결 시 사용할 수 있습니다.</p>
  </section>
{:else}
  <div class="stack">
    <section class="card import-card">
      <div class="section-intro">
        <h2>CSV / TSV 임포트</h2>
        <p class="muted small">
          스프레드시트 파일(UTF-8, 최대 10MB)로 노트를 한꺼번에 가져옵니다. · 온라인 전용
        </p>
      </div>
      <a class="action-link secondary" href={resolve('/(online)/import')}>임포트 시작 →</a>
    </section>

    <section class="card" aria-label="자동 백업 및 저장소 용량">
      <div class="section-head">
        <div class="section-intro">
          <h2>자동 백업 및 저장소 용량</h2>
          <p class="muted small">마지막 백업으로부터 36시간이 지나면 경고 배너가 표시됩니다.</p>
        </div>
        <div class="head-actions">
          <Button variant="ghost" {loading} onclick={() => void load()}>새로고침</Button>
          <a
            class="action-link primary"
            href={resolve('/api/v1/export')}
            download="dims-export.json"
          >
            전체 JSON 내보내기
          </a>
        </div>
      </div>

      {#if loading && !loaded && showSkeleton}
        <div class="skeleton-block skeleton" aria-hidden="true"></div>
      {:else if loading && !loaded}
        <p class="muted small">백업 상태를 불러오는 중…</p>
      {:else if error}
        <AlertBanner tone="alert" title="백업 상태를 불러오지 못했습니다">
          {error}
          {#snippet action()}
            {#if authRequired}
              <Button variant="primary" onclick={goLogin}>다시 로그인</Button>
            {/if}
            <Button variant="secondary" onclick={() => void load()}>다시 시도</Button>
          {/snippet}
        </AlertBanner>
      {:else if status}
        {#if warningKind}
          <AlertBanner tone="warning" title="백업을 확인하세요">
            {backupWarningMessage(warningKind)}
          </AlertBanner>
        {/if}

        <dl class="backup-stats">
          <div class="stat">
            <dt>마지막 백업</dt>
            <dd>
              {status.last_backup_at === null
                ? '백업 기록 없음'
                : formatDateTime(status.last_backup_at)}
            </dd>
          </div>
          <div class="stat">
            <dt>백업 크기</dt>
            <dd>
              {status.last_backup_size_bytes === null
                ? '—'
                : formatBytes(status.last_backup_size_bytes)}
            </dd>
          </div>
          <div class="stat">
            <dt>SQLite DB</dt>
            <dd>{formatBytes(status.usage_bytes.db)}</dd>
          </div>
          <div class="stat">
            <dt>미디어 저장소</dt>
            <dd>{formatBytes(status.usage_bytes.media)}</dd>
          </div>
        </dl>

        <details class="backup-details">
          <summary>백업·정리 상세</summary>
          <dl class="detail-rows">
            <div class="row">
              <dt>마지막 백업 시도</dt>
              <dd>{formatDateTime(status.last_backup_attempt_at)}</dd>
            </div>
            <div class="row">
              <dt>마지막 백업 실패</dt>
              <dd>
                {status.last_backup_error_at === null
                  ? '없음'
                  : formatDateTime(status.last_backup_error_at)}
              </dd>
            </div>
            <div class="row">
              <dt>마지막 정리</dt>
              <dd>{formatDateTime(status.last_purge_at)}</dd>
            </div>
            <div class="row">
              <dt>마지막 정리 실패</dt>
              <dd>
                {status.last_purge_error_at === null
                  ? '없음'
                  : formatDateTime(status.last_purge_error_at)}
              </dd>
            </div>
            <div class="row">
              <dt>백업 용량</dt>
              <dd>{formatBytes(status.usage_bytes.backups)}</dd>
            </div>
          </dl>
        </details>
      {/if}
    </section>

    <section class="card recovery-card" aria-label="서버 복구 절차 안내">
      <div class="section-intro">
        <h2>서버 복구 절차 안내</h2>
        <p class="muted small">
          백업 아카이브에서 전체 데이터베이스와 미디어를 복원하는 방법입니다.
        </p>
      </div>
      <div class="recovery-code" role="group" aria-label="복구 절차">
        <p>
          1. 앱을 중지한 뒤 DATA_DIR=/data node scripts/restore-backup.mjs /data/backups/&lt;백업
          파일&gt;.db 를 실행합니다.
        </p>
        <p>
          2. 스크립트가 quick_check·마이그레이션 호환성·새 epoch 갱신을 확인하고 srs.db 를
          교체합니다.
        </p>
        <p>3. 앱을 다시 시작하면 각 기기는 다음 풀에서 410 을 받아 전체를 다시 동기화합니다.</p>
      </div>
    </section>
  </div>
{/if}

<style>
  .stack {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-2);
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 20px 24px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
  }

  .import-card {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: var(--dims-space-2);
  }

  h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.4;
  }

  .section-intro {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px 16px;
  }

  .head-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--dims-space-1);
  }

  .head-actions :global(.btn) {
    min-height: 36px;
    padding: 0 10px;
    font-size: var(--dims-text-sm);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .small {
    margin: 0;
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .offline-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
  }

  .placeholder-card .section-head {
    justify-content: flex-start;
  }

  .action-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-button-pad-x);
    border: 1px solid transparent;
    border-radius: var(--dims-button-radius);
    font-size: var(--dims-button-font-size);
    font-weight: var(--dims-button-font-weight);
    line-height: var(--dims-button-line-height);
    letter-spacing: var(--dims-button-letter-spacing);
    white-space: nowrap;
    text-decoration: none;
  }

  .action-link.primary {
    background: var(--dims-ink);
    color: var(--dims-on-primary);
  }

  .action-link.primary:hover {
    background: color-mix(in srgb, var(--dims-ink) 88%, transparent);
  }

  .action-link.secondary {
    background: var(--dims-paper);
    border-color: var(--dims-border);
    color: var(--dims-ink);
  }

  .action-link.secondary:hover {
    background: var(--dims-soft);
  }

  .backup-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--dims-space-2);
    margin: 0;
    padding: 18px 20px;
    border-radius: var(--dims-radius-card);
    background: var(--dims-surface-tint);
  }

  .stat {
    min-width: 0;
  }

  .stat dt {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    line-height: 1.45;
  }

  .stat dd {
    margin: 4px 0 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-14);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .backup-details {
    font-size: var(--dims-text-xs);
  }

  .backup-details > summary {
    width: fit-content;
    cursor: pointer;
    color: var(--dims-ink-muted);
    font-weight: 600;
  }

  .detail-rows {
    margin: 8px 0 0;
    display: flex;
    flex-direction: column;
  }

  .row {
    display: flex;
    justify-content: space-between;
    gap: var(--dims-space-2);
    padding: 8px 0;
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
    word-break: break-word;
  }

  .recovery-code {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px 18px;
    border-radius: var(--dims-radius);
    background: var(--dims-soft);
    min-width: 0;
  }

  .recovery-code p {
    margin: 0;
    color: var(--dims-body);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  @media (max-width: 767px) {
    .card {
      padding: 16px;
    }

    .import-card {
      flex-direction: column;
      align-items: flex-start;
    }

    .head-actions {
      justify-content: flex-start;
    }

    .backup-stats {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .action-link {
      min-height: var(--dims-field-h);
    }
  }

  :global(html[data-device='phone']) .card {
    padding: 16px;
  }

  :global(html[data-device='phone']) .import-card {
    flex-direction: column;
    align-items: flex-start;
  }

  :global(html[data-device='phone']) .head-actions {
    justify-content: flex-start;
  }

  :global(html[data-device='phone']) .backup-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  :global(html[data-device='phone']) .action-link {
    min-height: var(--dims-field-h);
  }
</style>
