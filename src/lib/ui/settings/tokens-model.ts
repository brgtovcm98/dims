/**
 * P07 MCP token / activity log model (H P07, E 2·4·5절, J 8절).
 *
 * Pure formatting, validation, query and pagination helpers so the token
 * section and its unit tests never depend on the DOM or IndexedDB.
 */
import type { IssuedTokenResponse, TokenSummary } from '#lib/shared/schema/tokens.js';

export type { IssuedTokenResponse, TokenSummary };

export interface AuditItem {
  id: string;
  created_at: number;
  actor: string;
  token_id: string | null;
  action: string;
  target_ids: string[];
  summary: string;
}

export interface AuditListResult {
  items: AuditItem[];
  next_cursor: string | null;
}

export type TokenStatus = 'active' | 'revoked' | 'expired';
export type AuditActorFilter = 'all' | 'ui' | 'mcp' | 'sync';

export interface AuditFilters {
  actor: AuditActorFilter;
  action: string;
}

export const AUDIT_ACTIONS = [
  'mcp_add_notes',
  'mcp_update_note',
  'mcp_create_deck',
  'mcp_delete_notes',
  'mcp_suspend_cards',
  'token_issue',
  'token_revoke',
  'note_delete_confirmed',
  'device_revoke',
  'deck_name_conflict'
] as const;

export type AuditActionCode = (typeof AUDIT_ACTIONS)[number];

const AUDIT_ACTION_LABELS: Record<string, string> = {
  mcp_add_notes: 'MCP 초안 추가',
  mcp_update_note: 'MCP 노트 수정',
  mcp_create_deck: 'MCP 덱 생성',
  mcp_delete_notes: 'MCP 삭제 제안',
  mcp_suspend_cards: 'MCP 카드 보류',
  token_issue: '토큰 발급',
  token_revoke: '토큰 폐기',
  note_delete_confirmed: '삭제 확정',
  device_revoke: '기기 폐기',
  deck_name_conflict: '동기화 이름 충돌'
};

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? '활동';
}

const SUMMARY_SCOPE_LABELS: Record<string, string> = {
  read: '읽기',
  write: '쓰기'
};

function summaryScopeLabel(raw: string): string {
  return raw
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0)
    .map((scope) => SUMMARY_SCOPE_LABELS[scope] ?? scope)
    .join(', ');
}

/**
 * Converts the server's fixed audit summaries into Korean copy (H 2절 화면 문구).
 * Only known action/summary shapes are translated; anything else falls back to
 * the Korean action label and never exposes the raw English summary.
 */
export function auditSummaryLabel(action: string, summary: string): string {
  const fallback = auditActionLabel(action);
  switch (action) {
    case 'mcp_add_notes': {
      const match = /^added (\d+) notes?$/.exec(summary);
      return match ? `AI가 노트 ${match[1]}개를 추가했습니다` : fallback;
    }
    case 'mcp_update_note':
      return summary === 'note updated' ? 'AI가 노트를 수정했습니다' : fallback;
    case 'mcp_create_deck':
      return summary === 'deck created' ? 'AI가 덱을 만들었습니다' : fallback;
    case 'mcp_delete_notes': {
      const match = /^marked (\d+) notes? pending_delete$/.exec(summary);
      return match ? `AI가 노트 ${match[1]}개를 삭제 대기로 표시했습니다` : fallback;
    }
    case 'mcp_suspend_cards': {
      const suspended = /^suspended (\d+) cards?$/.exec(summary);
      if (suspended) return `AI가 카드 ${suspended[1]}개를 보류했습니다`;
      const unsuspended = /^unsuspended (\d+) cards?$/.exec(summary);
      if (unsuspended) return `AI가 카드 ${unsuspended[1]}개의 보류를 해제했습니다`;
      return fallback;
    }
    case 'token_issue': {
      const match = /^token issued \(scopes: ([^)]+)\)$/.exec(summary);
      if (!match) return fallback;
      const scopes = summaryScopeLabel(match[1] ?? '');
      return scopes ? `토큰을 발급했습니다 (권한: ${scopes})` : '토큰을 발급했습니다';
    }
    case 'token_revoke':
      return summary === 'token revoked' ? '토큰을 폐기했습니다' : fallback;
    case 'note_delete_confirmed':
      return summary === 'pending_delete confirmed' ? '삭제를 확정했습니다' : fallback;
    case 'device_revoke':
      return summary === 'device revoked' ? '기기를 폐기했습니다' : fallback;
    case 'deck_name_conflict': {
      const match = /^renamed to (.+)$/.exec(summary);
      const name = match?.[1]?.trim() ?? '';
      return name ? `덱 이름 충돌을 해소해 '${name}'(으)로 이름을 바꿨습니다` : fallback;
    }
    default:
      return fallback;
  }
}

export function auditActorLabel(actor: string, tokenName?: string | null): string {
  if (actor === 'ui') return 'UI';
  if (actor === 'sync') return '동기화';
  if (actor === 'mcp') return tokenName ? `MCP · ${tokenName}` : 'MCP';
  return '기타';
}

export function auditActionOptions(): { value: string; label: string }[] {
  return AUDIT_ACTIONS.map((action) => ({ value: action, label: auditActionLabel(action) }));
}

export function tokenStatus(token: TokenSummary, now: number): TokenStatus {
  if (token.revoked_at !== null) return 'revoked';
  if (token.expires_at !== null && token.expires_at <= now) return 'expired';
  return 'active';
}

export function tokenStatusLabel(status: TokenStatus): string {
  if (status === 'revoked') return '폐기됨';
  if (status === 'expired') return '만료됨';
  return '사용 중';
}

export function tokenStatusTone(status: TokenStatus): 'active' | 'danger' | 'neutral' {
  if (status === 'active') return 'active';
  if (status === 'revoked') return 'danger';
  return 'neutral';
}

export function tokenScopeLabel(scopes: readonly string[]): string {
  const ordered = ['read', 'write'].filter((scope) => scopes.includes(scope));
  return ordered.length > 0 ? ordered.join(', ') : scopes.join(', ');
}

export interface TokenFormValues {
  name: string;
  scopes: string[];
}

export interface TokenFormErrors {
  name?: string;
  scopes?: string;
}

export function validateTokenForm(values: TokenFormValues): TokenFormErrors {
  const errors: TokenFormErrors = {};
  const name = values.name.trim();
  if (name.length === 0) errors.name = '토큰 이름을 입력하세요.';
  else if (name.length > 100) errors.name = '토큰 이름은 100자 이하로 입력하세요.';
  if (values.scopes.length === 0) errors.scopes = '권한 범위를 하나 이상 선택하세요.';
  else if (values.scopes.some((scope) => scope !== 'read' && scope !== 'write')) {
    errors.scopes = '허용된 권한 범위는 read와 write뿐입니다.';
  }
  return errors;
}

/** Maps API status codes to Korean copy; never exposes server error text. */
export function tokensApiErrorMessage(status: number | undefined): string {
  if (status === 401) return '다시 로그인해 주세요.';
  if (status === 403) return '이 기기에서는 접근할 수 없습니다. 다시 로그인해 주세요.';
  if (status === 404) return '대상을 찾을 수 없습니다. 목록을 새로고침해 주세요.';
  if (status === 400 || status === 422) return '입력값을 확인해 주세요.';
  if (status === 429) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
  if (status !== undefined && status >= 500) {
    return '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

export function isAuthStatus(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

export interface AuditQueryInput extends AuditFilters {
  cursor?: string | null;
  limit?: number;
}

export function buildAuditQuery(input: AuditQueryInput): string {
  const params = new URLSearchParams();
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  if (input.cursor) params.set('cursor', input.cursor);
  if (input.actor !== 'all') params.set('actor', input.actor);
  if (input.action !== 'all' && input.action.length > 0) params.set('action', input.action);
  return params.toString();
}

export function appendAuditPage(
  current: readonly AuditItem[],
  page: AuditListResult
): { items: AuditItem[]; nextCursor: string | null } {
  const seen = new Set(current.map((item) => item.id));
  const fresh = page.items.filter((item) => !seen.has(item.id));
  return { items: [...current, ...fresh], nextCursor: page.next_cursor };
}

export interface McpConnectionInfo {
  mcpUrl: string;
  headerExample: string;
  command: string;
}

export function buildMcpConnectionInfo(origin: string): McpConnectionInfo {
  const base = origin.replace(/\/+$/, '') || 'http://localhost';
  const mcpUrl = `${base}/mcp`;
  return {
    mcpUrl,
    headerExample: 'Authorization: Bearer <토큰>',
    command: `claude mcp add --transport http dims ${mcpUrl} --header "Authorization: Bearer <발급한 토큰>"`
  };
}

export function formatTokenScopeSummary(scopes: readonly string[]): string {
  const label = tokenScopeLabel(scopes);
  return label ? `(${label})` : '';
}
