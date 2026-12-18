// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByLabelText, getByRole } from '@testing-library/dom';
import { app } from '../state/app.svelte.js';
import McpTokensSection from './McpTokensSection.svelte';
import type { AuditItem, IssuedTokenResponse, TokenSummary } from './tokens-model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');
const RAW_TOKEN = 'dims_mcp_live_secret_value_123';

const mounted: Array<{ instance: ReturnType<typeof mount>; target: HTMLElement }> = [];

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function mountSection(): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  const instance = mount(McpTokensSection, { target, props: {} });
  mounted.push({ instance, target });
  return target;
}

function tokenSummary(overrides: Partial<TokenSummary> = {}): TokenSummary {
  return {
    id: 'tok-1',
    name: 'Test Token',
    scopes: ['read'],
    created_at: NOW,
    expires_at: null,
    last_used_at: null,
    revoked_at: null,
    ...overrides
  };
}

function auditItem(overrides: Partial<AuditItem> & { id: string }): AuditItem {
  return {
    created_at: NOW,
    actor: 'ui',
    token_id: null,
    action: 'token_issue',
    target_ids: ['tok-1'],
    summary: 'token issued',
    ...overrides
  };
}

function installClipboardStub(): ReturnType<typeof vi.fn> {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText }
  });
  return writeText;
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false
    })
  });
  app.init();
});

beforeEach(() => {
  app.online = true;
  app.toasts = [];
  window.localStorage.clear();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const item of mounted.splice(0)) {
    await unmount(item.instance);
    item.target.remove();
  }
  app.online = true;
});

describe('P07 MCP tokens & activity section (H P07, D03)', () => {
  it('issues a token, shows the raw token once, clears it on close and revokes it', async () => {
    const clipboard = installClipboardStub();
    let tokens: TokenSummary[] = [];
    let audits: AuditItem[] = [];
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const value = String(url);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${value}`);
        if (value === '/api/v1/mcp-tokens' && method === 'GET') {
          return jsonResponse(200, { tokens });
        }
        if (value === '/api/v1/mcp-tokens' && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as { name: string; scopes: string[] };
          const issued: IssuedTokenResponse = {
            ...tokenSummary({ id: 'tok-1', name: body.name, scopes: body.scopes }),
            token: RAW_TOKEN
          };
          tokens = [issued];
          audits = [
            auditItem({
              id: 'audit-1',
              action: 'token_issue',
              summary: 'token issued (scopes: read)'
            }),
            ...audits
          ];
          return jsonResponse(201, issued);
        }
        if (value === '/api/v1/mcp-tokens/tok-1/revoke' && method === 'POST') {
          tokens = tokens.map((token) => ({ ...token, revoked_at: NOW + 5 }));
          audits = [
            auditItem({ id: 'audit-2', action: 'token_revoke', summary: 'token revoked' }),
            ...audits
          ];
          return jsonResponse(200, { id: 'tok-1', revoked_at: NOW + 5 });
        }
        if (value.startsWith('/api/v1/audit')) {
          return jsonResponse(200, { items: audits, next_cursor: null });
        }
        return jsonResponse(404, {});
      })
    );

    const target = mountSection();
    await waitFor(() => (target.textContent ?? '').includes('발급한 토큰이 없습니다'));
    expect(target.querySelector('.connection-bar .connection-command')?.textContent).toContain(
      `claude mcp add --transport http dims ${window.location.origin}/mcp`
    );
    expect(target.querySelector('details.connection-extra')).not.toBeNull();
    expect(target.textContent).toContain('Authorization: Bearer <토큰>');
    expect(target.textContent).toContain(
      `claude mcp add --transport http dims ${window.location.origin}/mcp`
    );
    expect(target.textContent).toContain('<발급한 토큰>');

    const allIssueButtons = [...target.querySelectorAll('button')].filter(
      (button) => button.getAttribute('aria-label') === '토큰 발급'
    );
    expect(allIssueButtons.length).toBeGreaterThan(0);
    allIssueButtons[0]!.click();
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const nameInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.input(nameInput, { target: { value: 'Test Token' } });
    await flush();
    const submit = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '토큰 발급'
    ) as HTMLButtonElement;
    fireEvent.click(submit);

    await waitFor(() =>
      (document.querySelector('[role="dialog"]')?.textContent ?? '').includes(
        '새 MCP 토큰이 발급되었습니다'
      )
    );
    const rawInput = document.querySelector('input[aria-label="토큰 원문"]') as HTMLInputElement;
    expect(rawInput.value).toBe(RAW_TOKEN);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      '보안을 위해 창을 닫으면 토큰 원문을 다시 볼 수 없습니다.'
    );
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index) ?? '';
      expect(localStorage.getItem(key) ?? '').not.toContain(RAW_TOKEN);
    }

    const copyButton = [...document.querySelectorAll('[role="dialog"] button')].find(
      (button) => button.textContent?.trim() === '복사'
    ) as HTMLButtonElement;
    fireEvent.click(copyButton);
    await waitFor(() => clipboard.mock.calls.length === 1);
    expect(clipboard).toHaveBeenCalledWith(RAW_TOKEN);

    const closeButton = [
      ...(document.querySelector('[role="dialog"]')?.querySelectorAll('button') ?? [])
    ].find((button) => (button.textContent ?? '').includes('닫기')) as HTMLButtonElement;
    fireEvent.click(closeButton);
    await waitFor(() => document.querySelector('[role="dialog"]') === null);
    expect(document.body.innerHTML).not.toContain(RAW_TOKEN);
    expect(document.querySelector('input[aria-label="토큰 원문"]')).toBeNull();

    await waitFor(() => (target.textContent ?? '').includes('Test Token'));
    expect(target.textContent).toContain('사용 중');
    expect(
      [...target.querySelectorAll('.token-table thead th')].map((item) => item.textContent?.trim())
    ).toEqual(['이름', '권한 범위', '만료일', '마지막 사용', '작업']);
    expect(target.querySelector('.token-table tbody td.name')?.getAttribute('title')).toContain(
      '생성'
    );
    expect(target.querySelector('.token-name-line .pill')?.textContent).toContain('사용 중');
    await waitFor(() => (target.textContent ?? '').includes('토큰 발급'));

    // Reopening starts at the input form and never shows the old raw token.
    const reopen = [...target.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === '토큰 발급'
    ) as HTMLButtonElement;
    reopen.click();
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const reopened = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(reopened.textContent).toContain('MCP 토큰 발급');
    expect(reopened.textContent).not.toContain(RAW_TOKEN);
    expect(document.body.innerHTML).not.toContain(RAW_TOKEN);
    const cancel = [...reopened.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '취소'
    ) as HTMLButtonElement;
    fireEvent.click(cancel);
    await waitFor(() => document.querySelector('[role="dialog"]') === null);

    const revoke = getByRole(target, 'button', { name: 'Test Token 폐기' }) as HTMLButtonElement;
    fireEvent.click(revoke);
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const confirmDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(confirmDialog.textContent).toContain('토큰을 폐기할까요?');
    const confirm = [...confirmDialog.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '폐기'
    ) as HTMLButtonElement;
    fireEvent.click(confirm);
    await waitFor(() => (target.textContent ?? '').includes('폐기됨'));
    expect(target.textContent).toContain('토큰 폐기');
    expect(calls.some((call) => call === 'POST /api/v1/mcp-tokens/tok-1/revoke')).toBe(true);
  });

  it('filters the audit table and appends cursor pages with 더 보기', async () => {
    const auditUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const value = String(url);
        if (value === '/api/v1/mcp-tokens') {
          return jsonResponse(200, { tokens: [tokenSummary()] });
        }
        if (value.startsWith('/api/v1/audit')) {
          auditUrls.push(value);
          const params = new URL(value, 'http://localhost').searchParams;
          if (params.get('actor') === 'ui') {
            return jsonResponse(200, {
              items: [
                auditItem({
                  id: 'filtered-1',
                  action: 'token_issue',
                  summary: 'token issued (scopes: read)'
                })
              ],
              next_cursor: null
            });
          }
          if (params.get('cursor') === 'cursor-1') {
            return jsonResponse(200, {
              items: [
                auditItem({ id: 'page-2', action: 'token_revoke', summary: 'token revoked' })
              ],
              next_cursor: null
            });
          }
          return jsonResponse(200, {
            items: [
              auditItem({
                id: 'page-1',
                action: 'mcp_add_notes',
                actor: 'mcp',
                token_id: 'tok-1',
                summary: 'added 1 notes'
              })
            ],
            next_cursor: 'cursor-1'
          });
        }
        return jsonResponse(404, {});
      })
    );

    const target = mountSection();
    await waitFor(() => (target.textContent ?? '').includes('AI가 노트 1개를 추가했습니다'));
    expect(target.textContent).toContain('MCP · Test Token');
    expect(target.textContent).toContain('MCP 초안 추가');
    expect(target.textContent).not.toContain('added 1 notes');
    expect(target.querySelectorAll('.audit-list .audit-row')).toHaveLength(1);
    expect(target.querySelector('.audit-row .badge')?.textContent?.trim()).toBe('MCP 초안 추가');

    fireEvent.click(getByRole(target, 'button', { name: '더 보기' }));
    await waitFor(() => (target.textContent ?? '').includes('토큰을 폐기했습니다'));
    expect(target.textContent).toContain('AI가 노트 1개를 추가했습니다');
    expect(target.textContent).not.toContain('token revoked');
    expect(auditUrls.some((url) => url.includes('cursor=cursor-1'))).toBe(true);

    const actorFilter = getByLabelText(target, '활동 주체 필터') as HTMLSelectElement;
    fireEvent.change(actorFilter, { target: { value: 'ui' } });
    await waitFor(() => (target.textContent ?? '').includes('토큰을 발급했습니다 (권한: 읽기)'));
    expect(target.textContent).not.toContain('AI가 노트 1개를 추가했습니다');
    expect(target.textContent).not.toContain('token issued');
    expect(auditUrls.at(-1)).toContain('actor=ui');

    const actionFilter = getByLabelText(target, '활동 동작 필터') as HTMLSelectElement;
    fireEvent.change(actionFilter, { target: { value: 'token_revoke' } });
    await waitFor(() => auditUrls.at(-1)?.includes('action=token_revoke') === true);
    expect(auditUrls.at(-1)).toContain('actor=ui');
    expect(auditUrls.at(-1)).not.toContain('cursor=');
  });

  it('shows Korean 401 errors with a re-login action and never leaks server English text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(401, { error: { code: 'unauthorized', message: 'A session is required' } })
      )
    );
    const target = mountSection();
    await waitFor(() => (target.textContent ?? '').includes('다시 로그인해 주세요.'));
    expect(target.textContent).not.toContain('A session is required');
    expect(target.querySelectorAll('button')).not.toHaveLength(0);
    expect(
      [...target.querySelectorAll('button')].some(
        (button) => button.textContent?.trim() === '다시 로그인'
      )
    ).toBe(true);
  });

  it('shows the offline notice without calling the API and reloads when online returns', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === '/api/v1/mcp-tokens') {
        return jsonResponse(200, { tokens: [] });
      }
      return jsonResponse(200, { items: [], next_cursor: null });
    });
    vi.stubGlobal('fetch', fetchMock);
    app.online = false;
    const target = mountSection();
    await flush();
    expect(target.textContent).toContain('인터넷 연결 시 표시');
    expect(fetchMock).not.toHaveBeenCalled();

    app.online = true;
    await waitFor(() => (target.textContent ?? '').includes('발급한 토큰이 없습니다'));
    expect(fetchMock).toHaveBeenCalled();
  });
});
