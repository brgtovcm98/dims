<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AlertBanner from '../components/AlertBanner.svelte';
  import Badge from '../components/Badge.svelte';
  import Button from '../components/Button.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import Icon from '../components/Icon.svelte';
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
    <section class="connection-bar" aria-label="Claude Code MCP 연결 안내">
      <div class="connection-main">
        <div class="connection-topline">
          <span class="connection-label">Claude Code MCP 연결 명령</span>
          <details class="connection-extra">
            <summary>MCP 주소 · 헤더 예시 · 토큰 입력</summary>
            <div class="connection-popover">
              <dl class="connection-facts">
                <div>
                  <dt>MCP 주소</dt>
                  <dd><code class="code-block">{connection.mcpUrl}</code></dd>
                </div>
                <div>
                  <dt>헤더 예시</dt>
                  <dd>
                    <code class="code-block">{connection.headerExample}</code>
                    <Button
                      variant="ghost"
                      ariaLabel="헤더 예시 복사"
                      onclick={() => void copyText('header', connection.headerExample)}
                    >
                      {copiedKey === 'header' ? '복사 완료' : '복사'}
                    </Button>
                  </dd>
                </div>
              </dl>
              <p class="muted small">
                &lt;토큰&gt;·&lt;발급한 토큰&gt; 자리에 발급받은 토큰을 직접 넣으세요. 실제 토큰은
                화면의 어느 저장소에도 남지 않습니다.
              </p>
            </div>
          </details>
        </div>
        <code class="connection-command">{connection.command}</code>
      </div>
      <Button
        variant="secondary"
        ariaLabel="연결 명령 복사"
        onclick={() => void copyText('command', connection.command)}
      >
        <Icon name="copy" size={14} />
        {copiedKey === 'command' ? '복사 완료' : '복사'}
      </Button>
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
          <table class="token-table">
            <thead>
              <tr>
                <th scope="col">이름</th>
                <th scope="col">권한 범위</th>
                <th scope="col">만료일</th>
                <th scope="col">마지막 사용</th>
                <th scope="col">작업</th>
              </tr>
            </thead>
            <tbody>
              {#each tokens as token (token.id)}
                {@const status = tokenStatus(token, now)}
                <tr>
                  <td class="name" title={`생성 ${formatDateTime(token.created_at)}`}>
                    <div class="token-name-line">
                      <span class="token-name">{token.name}</span>
                      <StatusPill label={tokenStatusLabel(status)} tone={tokenStatusTone(status)} />
                    </div>
                  </td>
                  <td class="mono">{tokenScopeLabel(token.scopes)}</td>
                  <td>
                    {token.expires_at === null ? '만료 없음' : formatDateTime(token.expires_at)}
                  </td>
                  <td>{formatDateTime(token.last_used_at)}</td>
                  <td class="action-cell">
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
        <ul class="audit-list">
          {#each auditItems as item (item.id)}
            <li class="audit-row">
              <Badge label={auditActionLabel(item.action)} />
              <span class="audit-content">
                <span class="audit-actor">
                  {auditActorLabel(
                    item.actor,
                    item.token_id ? tokenNameById.get(item.token_id) : null
                  )}
                </span>
                <span class="audit-summary-text">
                  {auditSummaryLabel(item.action, item.summary)}
                </span>
              </span>
              <time class="audit-time">{formatDateTime(item.created_at)}</time>
            </li>
          {/each}
        </ul>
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
    gap: 14px;
    padding: 20px 24px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-paper);
    min-width: 0;
  }

  .connection-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px 16px;
    padding: 14px 21px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
    background: var(--dims-tint);
    min-width: 0;
  }

  .connection-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .connection-topline {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .connection-label {
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.45;
  }

  .connection-command {
    display: block;
    color: var(--dims-ink);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    line-height: 1.5;
    white-space: nowrap;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .connection-bar :global(.btn) {
    min-height: 36px;
    padding: 0 13px;
    gap: 6px;
    font-size: var(--dims-text-sm);
  }

  .connection-extra {
    position: relative;
    min-width: 0;
    font-size: var(--dims-text-xs);
  }

  .connection-extra > summary {
    width: fit-content;
    cursor: pointer;
    color: var(--dims-ink-muted);
    font-weight: var(--dims-font-weight-medium);
  }

  .connection-popover {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 25;
    width: min(560px, calc(100vw - 64px));
    padding: 12px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius);
    background: var(--dims-paper);
    box-shadow: var(--dims-shadow-popover);
  }

  .connection-facts {
    display: grid;
    gap: 6px;
    margin: 8px 0;
  }

  .connection-facts > div {
    display: grid;
    grid-template-columns: 86px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .connection-facts dt {
    color: var(--dims-ink-muted);
    font-weight: 600;
  }

  .connection-facts dd {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
  }

  .code-block {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-sm);
    background: var(--dims-paper);
    color: var(--dims-body);
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    overflow-x: auto;
    white-space: nowrap;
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
    font-size: var(--dims-text-16);
    font-weight: var(--dims-font-weight-bold);
    line-height: 1.4;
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

  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--dims-line);
    border-radius: var(--dims-radius-card);
  }

  .token-table {
    width: 100%;
    min-width: 600px;
    border-collapse: collapse;
    font-size: var(--dims-text-sm);
  }

  .token-table th,
  .token-table td {
    padding: 10px 16px;
    border-bottom: 1px solid var(--dims-line);
    text-align: left;
    vertical-align: middle;
  }

  .token-table th {
    background: var(--dims-paper);
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: var(--dims-font-weight-medium);
    line-height: 1.45;
    white-space: nowrap;
  }

  .token-table tbody tr:last-child td {
    border-bottom: 0;
  }

  .token-name-line {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .token-name {
    color: var(--dims-ink);
    font-weight: var(--dims-font-weight-semibold);
    word-break: break-word;
  }

  .mono {
    font-family: var(--dims-font-mono);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .action-cell :global(.btn) {
    min-height: 30px;
    padding: 0 8px;
    border-color: transparent;
    background: transparent;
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
    align-items: center;
    gap: 8px 12px;
  }

  .audit-filters label {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 6px;
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    font-weight: 600;
  }

  .audit-filters :global(.select-field) {
    width: auto;
    min-width: 92px;
  }

  .audit-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .audit-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding: 10px 0;
    border-bottom: 1px solid var(--dims-line);
  }

  .audit-row:last-child {
    border-bottom: 0;
  }

  .audit-content {
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
    color: var(--dims-body);
    font-size: var(--dims-text-sm);
    line-height: 1.45;
  }

  .audit-actor {
    color: var(--dims-ink);
    font-weight: var(--dims-font-weight-medium);
  }

  .audit-summary-text {
    overflow-wrap: anywhere;
  }

  .audit-time {
    color: var(--dims-ink-muted);
    font-size: var(--dims-text-xs);
    white-space: nowrap;
  }

  .more-row {
    display: flex;
    justify-content: center;
  }

  .skeleton-block {
    min-height: 120px;
  }

  @media (max-width: 767px) {
    .card {
      padding: 16px;
    }

    .connection-bar {
      flex-direction: column;
      align-items: stretch;
      padding: 14px 16px;
    }

    .connection-bar :global(.btn) {
      align-self: flex-start;
    }

    .token-table th,
    .token-table td {
      padding: 10px 12px;
    }

    .audit-filters {
      width: 100%;
    }

    .audit-filters label {
      flex: 1 1 140px;
    }

    .audit-row {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .audit-time {
      grid-column: 2;
    }
  }

  :global(html[data-device='phone']) .card {
    padding: 16px;
  }

  :global(html[data-device='phone']) .connection-bar {
    flex-direction: column;
    align-items: stretch;
    padding: 14px 16px;
  }

  :global(html[data-device='phone']) .connection-bar :global(.btn) {
    align-self: flex-start;
  }

  :global(html[data-device='phone']) .token-table th,
  :global(html[data-device='phone']) .token-table td {
    padding: 10px 12px;
  }

  :global(html[data-device='phone']) .audit-filters {
    width: 100%;
  }

  :global(html[data-device='phone']) .audit-filters label {
    flex: 1 1 140px;
  }

  :global(html[data-device='phone']) .audit-row {
    grid-template-columns: auto minmax(0, 1fr);
  }

  :global(html[data-device='phone']) .audit-time {
    grid-column: 2;
  }
</style>
