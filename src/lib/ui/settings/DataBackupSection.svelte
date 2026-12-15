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
    <section class="card">
      <div class="section-head">
        <h2>CSV/TSV 임포트</h2>
      </div>
      <p class="muted">
        CSV/TSV 파일의 노트를 노트 유형·덱·열 매핑에 맞춰 가져옵니다. 미리보기 후 실행합니다.
      </p>
      <div>
        <a class="link-button" href={resolve('/(online)/import')}>CSV/TSV 임포트</a>
      </div>
    </section>

    <section class="card" aria-label="백업·내보내기">
      <div class="section-head">
        <div>
          <h2>백업·내보내기</h2>
          <p class="muted small">서버의 일간 백업 상태와 디스크 사용량입니다.</p>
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

        <dl class="rows">
          <div class="row">
            <dt>마지막 백업</dt>
            <dd>
              {status.last_backup_at === null
                ? '백업 기록 없음'
                : formatDateTime(status.last_backup_at)}
            </dd>
          </div>
          <div class="row">
            <dt>백업 크기</dt>
            <dd>
              {status.last_backup_size_bytes === null
                ? '—'
                : formatBytes(status.last_backup_size_bytes)}
            </dd>
          </div>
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
            <dt>DB</dt>
            <dd>{formatBytes(status.usage_bytes.db)}</dd>
          </div>
          <div class="row">
            <dt>미디어</dt>
            <dd>{formatBytes(status.usage_bytes.media)}</dd>
          </div>
          <div class="row">
            <dt>백업</dt>
            <dd>{formatBytes(status.usage_bytes.backups)}</dd>
          </div>
        </dl>

        <div class="actions">
          <Button variant="secondary" {loading} onclick={() => void load()}>새로고침</Button>
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- download endpoint -->
          <a class="link-button" href="/api/v1/export" download="dims-export.json">
            전체 JSON 내보내기
          </a>
        </div>
      {/if}

      <div class="recovery-guide">
        <h3>서버 복구 절차</h3>
        <p class="muted small">
          앱을 중지한 뒤 서버에서 복원 스크립트로 백업 파일을 복원하고 앱을 다시 시작합니다. 복원 뒤
          첫 동기화에서 각 기기는 서버 상태를 다시 받습니다. 자세한 절차는 운영 문서의 백업 절을
          따릅니다.
        </p>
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
    gap: var(--dims-space-2);
    padding: var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    min-width: 0;
  }

  h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
  }

  h3 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
  }

  .section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--dims-space-1);
  }

  .muted {
    color: var(--dims-ink-muted);
  }

  .small {
    margin: 0;
    font-size: var(--dims-text-xs);
  }

  .offline-note {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
    font-weight: 600;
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
    word-break: break-word;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
    align-items: center;
  }

  .link-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: var(--dims-button-h);
    padding: 0 var(--dims-space-2);
    border: 1px solid var(--dims-border);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    color: var(--dims-ink);
    font-size: var(--dims-text-sm);
    font-weight: 600;
    text-decoration: none;
  }

  .link-button:hover {
    background: var(--dims-soft);
  }

  .recovery-guide {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: var(--dims-space-2);
    border-top: 1px solid var(--dims-line);
  }
</style>
