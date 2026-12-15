import { describe, expect, it } from 'vitest';
import {
  appendAuditPage,
  auditActionLabel,
  auditActorLabel,
  buildAuditQuery,
  buildMcpConnectionInfo,
  formatTokenScopeSummary,
  isAuthStatus,
  tokenScopeLabel,
  tokenStatus,
  tokenStatusLabel,
  tokenStatusTone,
  tokensApiErrorMessage,
  validateTokenForm,
  type AuditItem,
  type TokenSummary
} from './tokens-model.js';

const NOW = Date.parse('2026-01-10T00:00:00.000Z');

function token(overrides: Partial<TokenSummary> = {}): TokenSummary {
  return {
    id: 't1',
    name: 'Claude Code',
    scopes: ['read'],
    created_at: NOW,
    expires_at: null,
    last_used_at: null,
    revoked_at: null,
    ...overrides
  };
}

describe('token model', () => {
  it('derives active, revoked and expired status labels and tones', () => {
    expect(tokenStatus(token(), NOW)).toBe('active');
    expect(tokenStatus(token({ revoked_at: NOW - 1 }), NOW)).toBe('revoked');
    expect(tokenStatus(token({ expires_at: NOW - 1 }), NOW)).toBe('expired');
    expect(tokenStatus(token({ expires_at: NOW + 1 }), NOW)).toBe('active');
    expect(tokenStatusLabel('active')).toBe('사용 중');
    expect(tokenStatusLabel('revoked')).toBe('폐기됨');
    expect(tokenStatusLabel('expired')).toBe('만료됨');
    expect(tokenStatusTone('active')).toBe('active');
    expect(tokenStatusTone('revoked')).toBe('danger');
    expect(tokenStatusTone('expired')).toBe('neutral');
  });

  it('formats scopes and validates the D03 form', () => {
    expect(tokenScopeLabel(['write', 'read'])).toBe('read, write');
    expect(tokenScopeLabel(['write'])).toBe('write');
    expect(formatTokenScopeSummary(['read', 'write'])).toBe('(read, write)');
    expect(validateTokenForm({ name: ' ', scopes: ['read'] })).toEqual({
      name: '토큰 이름을 입력하세요.'
    });
    expect(validateTokenForm({ name: 'x'.repeat(101), scopes: ['read'] }).name).toBe(
      '토큰 이름은 100자 이하로 입력하세요.'
    );
    expect(validateTokenForm({ name: 'ok', scopes: [] })).toEqual({
      scopes: '권한 범위를 하나 이상 선택하세요.'
    });
    expect(validateTokenForm({ name: 'ok', scopes: ['read'] })).toEqual({});
  });
});

describe('audit model', () => {
  it('builds filtered cursor queries', () => {
    expect(
      buildAuditQuery({
        actor: 'all',
        action: 'all',
        cursor: null,
        limit: 20
      })
    ).toBe('limit=20');
    expect(
      buildAuditQuery({
        actor: 'mcp',
        action: 'mcp_add_notes',
        cursor: '1700000000000:id-1',
        limit: 20
      })
    ).toBe('limit=20&cursor=1700000000000%3Aid-1&actor=mcp&action=mcp_add_notes');
  });

  it('appends cursor pages without duplicating items', () => {
    const item = (id: string): AuditItem => ({
      id,
      created_at: NOW,
      actor: 'ui',
      token_id: null,
      action: 'token_issue',
      target_ids: [],
      summary: 'token issued'
    });
    const first = appendAuditPage([], {
      items: [item('a'), item('b')],
      next_cursor: 'cursor-1'
    });
    expect(first.items.map((row) => row.id)).toEqual(['a', 'b']);
    expect(first.nextCursor).toBe('cursor-1');

    const second = appendAuditPage(first.items, {
      items: [item('b'), item('c')],
      next_cursor: null
    });
    expect(second.items.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(second.nextCursor).toBeNull();
  });

  it('labels actors and actions in Korean', () => {
    expect(auditActorLabel('ui')).toBe('UI');
    expect(auditActorLabel('sync')).toBe('동기화');
    expect(auditActorLabel('mcp')).toBe('MCP');
    expect(auditActorLabel('mcp', 'Laptop')).toBe('MCP · Laptop');
    expect(auditActionLabel('mcp_add_notes')).toBe('MCP 초안 추가');
    expect(auditActionLabel('token_issue')).toBe('토큰 발급');
    expect(auditActionLabel('token_revoke')).toBe('토큰 폐기');
    expect(auditActionLabel('unknown_action')).toBe('활동');
  });

  it('builds the Claude Code connection guide with placeholders only', () => {
    const info = buildMcpConnectionInfo('https://dims.example.com/');
    expect(info.mcpUrl).toBe('https://dims.example.com/mcp');
    expect(info.headerExample).toBe('Authorization: Bearer <토큰>');
    expect(info.command).toBe(
      'claude mcp add --transport http dims https://dims.example.com/mcp --header "Authorization: Bearer <발급한 토큰>"'
    );
  });

  it('maps HTTP statuses to Korean messages and flags auth failures', () => {
    expect(tokensApiErrorMessage(401)).toBe('다시 로그인해 주세요.');
    expect(tokensApiErrorMessage(403)).toContain('다시 로그인해 주세요.');
    expect(tokensApiErrorMessage(500)).toContain('서버 오류');
    expect(tokensApiErrorMessage(503)).not.toContain('Internal');
    expect(tokensApiErrorMessage(undefined)).toBe(
      '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'
    );
    expect(isAuthStatus(401)).toBe(true);
    expect(isAuthStatus(403)).toBe(true);
    expect(isAuthStatus(500)).toBe(false);
  });
});
