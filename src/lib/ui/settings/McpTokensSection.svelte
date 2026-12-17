<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Button from '../components/Button.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Select from '../components/Select.svelte';
  import StatusPill from '../components/StatusPill.svelte';
  import { formatDateTime } from '../format.js';
  import { app } from '../state/app.svelte.js';
  import McpTokenDialog from './TokenDialog.svelte';
  import { createHttpTokensApi } from './tokens-api.js';
  import {
    appendAuditPage,
    auditActionLabel,
    auditActionOptions,
    auditActorLabel,
    auditSummaryLabel,
    buildMcpConnectionInfo,
    tokenScopeLabel,
    tokenStatus,
    tokenStatusLabel,
    tokenStatusTone,
    type AuditActorFilter,
    type AuditFilters,
    type AuditItem,
    type IssuedTokenResponse,
    type TokenSummary
  } from './tokens-model.js';

  const AUDIT_PAGE_SIZE = 20;
  const api = createHttpTokensApi();

  let tokens = $state<TokenSummary[]>([]);
  let tokensLoading = $state(false);
  let tokensLoaded = $state(false);
  let tokensError = $state('');
  let tokensAuthRequired = $state(false);

  let auditItems = $state<AuditItem[]>([]);
  let auditNextCursor = $state<string | null>(null);
  let auditLoading = $state(false);
  let auditLoaded = $state(false);
  let auditError = $state('');
  let auditAuthRequired = $state(false);
  let filters = $state<AuditFilters>({ actor: 'all', action: 'all' });

  let showSkeleton = $state(false);
  let now = $state(Date.now());
  let origin = $state('');
  let issueOpen = $state(false);
  let revokeTarget = $state<TokenSummary | null>(null);
  let revokeBusy = $state(false);
  let actionError = $state('');
  let copiedKey = $state('');

  let tokensRequest = 0;
  let auditRequest = 0;

  let connection = $derived(buildMcpConnectionInfo(origin || 'http://localhost'));
  let tokenNameById = $derived(new Map(tokens.map((token) => [token.id, token.name])));

  $effect(() => {
    if (!app.online) {
      clearOffline();
      return;
    }
    if (!tokensLoading && !tokensLoaded && !tokensError) void loadTokens();
    if (!auditLoading && !auditLoaded && !auditError) void loadAudit(false);
  });

  onMount(() => {
    app.init();
    origin = window.location.origin;
    const skeletonTimer = window.setTimeout(() => (showSkeleton = true), 300);
    const statusTimer = window.setInterval(() => (now = Date.now()), 60_000);
    return () => {
      window.clearTimeout(skeletonTimer);
      window.clearInterval(statusTimer);
    };
  });

  function clearOffline(): void {
    tokensRequest += 1;
    auditRequest += 1;
    tokens = [];
    tokensLoaded = false;
    tokensLoading = false;
    tokensError = '';
    tokensAuthRequired = false;
    auditItems = [];
    auditNextCursor = null;
    auditLoaded = false;
    auditLoading = false;
    auditError = '';
    auditAuthRequired = false;
    actionError = '';
    revokeTarget = null;
    issueOpen = false;
  }

  async function loadTokens(): Promise<void> {
    if (!app.online) return;
    const request = ++tokensRequest;
    tokensLoading = true;
    tokensError = '';
    tokensAuthRequired = false;
    const outcome = await api.list();
    if (request !== tokensRequest) return;
    tokensLoading = false;
    if (outcome.ok) {
      tokens = outcome.data;
      tokensLoaded = true;
      tokensError = '';
      now = Date.now();
    } else {
      tokensError = outcome.message;
      tokensAuthRequired = outcome.authRequired;
      tokensLoaded = false;
    }
  }

  async function loadAudit(append: boolean): Promise<void> {
    if (!app.online) return;
    if (append && !auditNextCursor) return;
    const request = ++auditRequest;
    auditLoading = true;
    auditError = '';
    auditAuthRequired = false;
    const outcome = await api.audit({
      actor: filters.actor,
      action: filters.action,
      cursor: append ? auditNextCursor : null,
      limit: AUDIT_PAGE_SIZE
    });
    if (request !== auditRequest) return;
    auditLoading = false;
    if (outcome.ok) {
      if (append) {
        const merged = appendAuditPage(auditItems, outcome.data);
        auditItems = merged.items;
        auditNextCursor = merged.nextCursor;
      } else {
        auditItems = outcome.data.items;
        auditNextCursor = outcome.data.next_cursor;
      }
      auditLoaded = true;
      auditError = '';
    } else {
      auditError = outcome.message;
      auditAuthRequired = outcome.authRequired;
      if (!append) auditLoaded = false;
    }
  }

  async function onIssued(_issued: IssuedTokenResponse): Promise<void> {
    app.toast('토큰을 발급했습니다.');
    await Promise.all([loadTokens(), loadAudit(false)]);
  }

  async function confirmRevoke(): Promise<void> {
    if (!revokeTarget || revokeBusy) return;
    revokeBusy = true;
    actionError = '';
    const outcome = await api.revoke(revokeTarget.id);
    revokeBusy = false;
    revokeTarget = null;
    if (!outcome.ok) {
      actionError = outcome.message;
      if (outcome.authRequired) {
        tokensAuthRequired = true;
        auditAuthRequired = true;
      }
      app.toast(outcome.message);
      return;
    }
    app.toast('토큰을 폐기했습니다.');
    now = Date.now();
    await Promise.all([loadTokens(), loadAudit(false)]);
  }

  function changeActor(event: Event): void {
    filters = {
      ...filters,
      actor: (event.currentTarget as HTMLSelectElement).value as AuditActorFilter
    };
    void loadAudit(false);
  }

  function changeAction(event: Event): void {
    filters = { ...filters, action: (event.currentTarget as HTMLSelectElement).value };
    void loadAudit(false);
  }

  async function copyText(key: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copiedKey = key;
    } catch {
      app.toast('복사하지 못했습니다. 직접 선택해 복사하세요.');
    }
  }

  function goLogin(): void {
    void goto(resolve('/login'));
  }
</script>

{#if !app.online}
  <section class="card offline-card" role="status">
    <span class="offline-icon" aria-hidden="true">☁</span>
    <h2>인터넷에 연결되면 표시됩니다</h2>
    <p class="offline-note">인터넷 연결 시 표시</p>
    <p class="muted small">
      MCP 토큰 목록·발급·폐기와 활동 기록은 서버에서 불러옵니다. 오프라인에서는 확인하거나 바꿀 수
      없고, 연결되면 자동으로 다시 불러옵니다.
    </p>
    <p class="muted small">일반·학습 탭과 이 기기 상태는 오프라인에서도 사용할 수 있습니다.</p>
  </section>
{:else}
  <div class="stack">
    <section class="card" aria-label="Claude Code MCP 연결 안내">
      <div class="section-head">
        <h2>Claude Code MCP 연결</h2>
      </div>
      <div class="connection-grid">
        <div class="connection-row">
          <span class="label">MCP 주소</span>
          <code class="code-block">{connection.mcpUrl}</code>
        </div>
        <div class="connection-row">
          <span class="label">헤더 예시</span>
          <div class="copy-row">
            <code class="code-block">{connection.headerExample}</code>
            <Button
              variant="secondary"
              onclick={() => void copyText('header', connection.headerExample)}
            >
              {copiedKey === 'header' ? '복사 완료' : '복사'}
            </Button>
          </div>
        </div>
        <div class="connection-row">
          <span class="label">Claude Code 연결 명령</span>
          <div class="copy-row">
            <code class="code-block">{connection.command}</code>
            <Button
              variant="secondary"
              ariaLabel="연결 명령 복사"
              onclick={() => void copyText('command', connection.command)}
            >
              {copiedKey === 'command' ? '복사 완료' : '복사'}
            </Button>
          </div>
        </div>
      </div>
      <p class="muted small">
        &lt;토큰&gt;·&lt;발급한 토큰&gt; 자리에 발급받은 토큰을 직접 넣으세요. 실제 토큰은 화면의
        어느 저장소에도 남지 않습니다.
      </p>
    </section>

    <section class="card" aria-label="MCP 접근 토큰">
      <div class="section-head">
        <div>
          <h2>MCP 접근 토큰</h2>
          <p class="muted small">
            AI 클라이언트가 초안 추가·삭제 제안을 보낼 때 사용하는 토큰입니다.
          </p>
        </div>
        <Button
          variant="primary"
          ariaLabel="토큰 발급"
          onclick={() => {
            actionError = '';
            issueOpen = true;
          }}
        >
          + 토큰 발급
        </Button>
      </div>

      {#if actionError}
        <AlertBanner tone="alert" title="처리하지 못했습니다">{actionError}</AlertBanner>
      {/if}

      {#if tokensLoading && !tokensLoaded && showSkeleton}
        <div class="skeleton-block skeleton" aria-hidden="true"></div>
      {:else if tokensLoading && !tokensLoaded}
        <p class="muted small">토큰 목록을 불러오는 중…</p>
      {:else if tokensError}
        <AlertBanner tone="alert" title="토큰 목록을 불러오지 못했습니다">
          {tokensError}
          {#snippet action()}
            {#if tokensAuthRequired}
              <Button variant="primary" onclick={goLogin}>다시 로그인</Button>
            {/if}
            <Button variant="secondary" onclick={() => void loadTokens()}>다시 시도</Button>
          {/snippet}
        </AlertBanner>
      {:else if tokensLoaded && tokens.length === 0}
        <div class="empty-state">
          <p>발급한 토큰이 없습니다</p>
          <Button
            variant="primary"
            ariaLabel="토큰 발급"
            onclick={() => {
              actionError = '';
              issueOpen = true;
            }}
          >
            토큰 발급
          </Button>
        </div>
      {:else if tokens.length > 0}
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">권한 범위</th>
                <th scope="col">생성 시각</th>
                <th scope="col">만료일</th>
                <th scope="col">마지막 사용</th>
                <th scope="col">상태</th>
                <th scope="col">작업</th>
              </tr>
            </thead>
            <tbody>
              {#each tokens as token (token.id)}
                {@const status = tokenStatus(token, now)}
                <tr>
                  <td class="name">{token.name}</td>
                  <td class="mono">{tokenScopeLabel(token.scopes)}</td>
                  <td>{formatDateTime(token.created_at)}</td>
                  <td>
                    {token.expires_at === null ? '만료 없음' : formatDateTime(token.expires_at)}
                  </td>
                  <td>{formatDateTime(token.last_used_at)}</td>
                  <td>
                    <StatusPill label={tokenStatusLabel(status)} tone={tokenStatusTone(status)} />
                  </td>
                  <td>
                    {#if token.revoked_at === null}
                      <Button
                        variant="reject"
                        ariaLabel={`${token.name} 폐기`}
                        onclick={() => (revokeTarget = token)}
                      >
                        폐기
                      </Button>
                    {:else}
                      <span class="muted small">—</span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>

    <section class="card" aria-label="활동 기록">
      <div class="section-head">
        <div>
          <h2>최근 활동 기록</h2>
          <p class="muted small">MCP 쓰기·삭제 제안 및 기기·토큰 폐기 이력입니다.</p>
        </div>
        <div class="audit-filters">
          <label>
            <span>주체</span>
            <Select
              size="compact"
              aria-label="활동 주체 필터"
              value={filters.actor}
              onchange={changeActor}
            >
              <option value="all">전체</option>
              <option value="ui">UI</option>
              <option value="mcp">MCP</option>
              <option value="sync">동기화</option>
            </Select>
          </label>
          <label>
            <span>동작</span>
            <Select
              size="compact"
              aria-label="활동 동작 필터"
              value={filters.action}
              onchange={changeAction}
            >
              <option value="all">전체</option>
              {#each auditActionOptions() as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </Select>
          </label>
        </div>
      </div>

      {#if auditError}
        <AlertBanner tone="alert" title="활동 기록을 불러오지 못했습니다">
          {auditError}
          {#snippet action()}
            {#if auditAuthRequired}
              <Button variant="primary" onclick={goLogin}>다시 로그인</Button>
            {/if}
            <Button variant="secondary" onclick={() => void loadAudit(auditItems.length > 0)}>
              다시 시도
            </Button>
          {/snippet}
        </AlertBanner>
      {/if}

      {#if auditLoading && !auditLoaded && auditItems.length === 0 && showSkeleton}
        <div class="skeleton-block skeleton" aria-hidden="true"></div>
      {:else if auditLoading && !auditLoaded && auditItems.length === 0}
        <p class="muted small">활동 기록을 불러오는 중…</p>
      {:else if auditLoaded && auditItems.length === 0 && !auditError}
        <p class="empty-line">활동 기록이 없습니다.</p>
      {:else if auditItems.length > 0}
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">시각</th>
                <th scope="col">주체</th>
                <th scope="col">동작</th>
                <th scope="col">요약</th>
              </tr>
            </thead>
            <tbody>
              {#each auditItems as item (item.id)}
                <tr>
                  <td>{formatDateTime(item.created_at)}</td>
                  <td>
                    {auditActorLabel(
                      item.actor,
                      item.token_id ? tokenNameById.get(item.token_id) : null
                    )}
                  </td>
                  <td><span class="action-badge">{auditActionLabel(item.action)}</span></td>
                  <td class="summary">{auditSummaryLabel(item.action, item.summary)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if auditNextCursor}
          <div class="more-row">
            <Button variant="secondary" loading={auditLoading} onclick={() => void loadAudit(true)}>
              더 보기
            </Button>
          </div>
        {/if}
      {/if}
    </section>
  </div>
{/if}

{#if issueOpen}
  <McpTokenDialog {api} {onIssued} onClose={() => (issueOpen = false)} />
{/if}

<ConfirmDialog
  open={revokeTarget !== null}
  title="토큰을 폐기할까요?"
  description="폐기한 토큰은 즉시 사용할 수 없게 되며 되돌릴 수 없습니다."
  confirmLabel="폐기"
  tone="danger"
  busy={revokeBusy}
  onconfirm={confirmRevoke}
  oncancel={() => (revokeTarget = null)}
>
  {#if revokeTarget}
    <p class="muted small">
      {revokeTarget.name} · {tokenScopeLabel(revokeTarget.scopes)}
    </p>
  {/if}
</ConfirmDialog>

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
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
  }

  .offline-card {
    align-items: center;
    text-align: center;
    padding: var(--dims-space-4) var(--dims-space-2);
  }

  .offline-icon {
    font-size: var(--dims-text-hero);
    line-height: 1;
    color: var(--dims-ink-muted);
  }

  h2 {
    margin: 0;
    color: var(--dims-ink);
    font-size: var(--dims-text-md);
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

  .connection-grid {
    display: flex;
    flex-direction: column;
    gap: var(--dims-space-1);
  }

  .connection-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .label {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .copy-row {
    display: flex;
    align-items: stretch;
    gap: var(--dims-space-1);
    min-width: 0;
  }

  .code-block {
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-tint);
    color: var(--dims-body);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    overflow-x: auto;
    white-space: nowrap;
  }

  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  th,
  td {
    padding: var(--dims-space-1) 10px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: middle;
  }

  th {
    background: var(--dims-soft);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  tr:last-child td {
    border-bottom: 0;
  }

  .name {
    font-weight: 600;
    color: var(--dims-ink);
    word-break: break-word;
  }

  .mono {
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .summary {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    word-break: break-word;
  }

  .action-badge {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0 var(--dims-space-1);
    border-radius: 999px;
    background: var(--dims-soft);
    color: var(--dims-ink);
    font-size: var(--dims-text-xs);
    font-weight: 600;
    white-space: nowrap;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--dims-space-1);
    padding: var(--dims-space-2) 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .empty-state p {
    margin: 0;
  }

  .empty-line {
    margin: 0;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-sm);
  }

  .audit-filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dims-space-1);
  }

  .audit-filters label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .more-row {
    display: flex;
    justify-content: center;
  }

  .skeleton-block {
    min-height: 120px;
  }

  @media (max-width: 767px) {
    .copy-row {
      flex-direction: column;
    }

    .audit-filters {
      width: 100%;
    }

    .audit-filters label {
      flex: 1 1 140px;
      min-width: 0;
    }
  }

  :global(html[data-device='phone']) .copy-row {
    flex-direction: column;
  }

  :global(html[data-device='phone']) .audit-filters {
    width: 100%;
  }

  :global(html[data-device='phone']) .audit-filters label {
    flex: 1 1 140px;
    min-width: 0;
  }
</style>
