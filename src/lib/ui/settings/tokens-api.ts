/**
 * Online-only MCP token and audit API client (E 2절, H P07).
 *
 * The raw token only ever exists in the `issue` response; nothing here logs or
 * stores it. All failures become Korean messages with an auth flag.
 */
import {
  buildAuditQuery,
  isAuthStatus,
  tokensApiErrorMessage,
  type AuditFilters,
  type AuditListResult,
  type IssuedTokenResponse,
  type TokenSummary
} from './tokens-model.js';

export type TokensOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; offline: boolean; status?: number; authRequired: boolean; message: string };

export interface IssueTokenInput {
  name: string;
  scopes: string[];
}

export interface TokensApi {
  list(): Promise<TokensOutcome<TokenSummary[]>>;
  issue(input: IssueTokenInput): Promise<TokensOutcome<IssuedTokenResponse>>;
  revoke(id: string): Promise<TokensOutcome<{ id: string; revokedAt: number }>>;
  audit(
    input: AuditFilters & { cursor?: string | null; limit?: number }
  ): Promise<TokensOutcome<AuditListResult>>;
}

function failure<T>(status: number | undefined): TokensOutcome<T> {
  return {
    ok: false,
    offline: false,
    ...(status === undefined ? {} : { status }),
    authRequired: isAuthStatus(status),
    message: tokensApiErrorMessage(status)
  };
}

function networkFailure<T>(): TokensOutcome<T> {
  return {
    ok: false,
    offline: true,
    authRequired: false,
    message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
  };
}

export function createHttpTokensApi(fetchImpl: typeof fetch = fetch): TokensApi {
  return {
    async list() {
      try {
        const response = await fetchImpl('/api/v1/mcp-tokens', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json()) as { tokens?: TokenSummary[] };
          return { ok: true, data: Array.isArray(body.tokens) ? body.tokens : [] };
        }
        return failure(response.status);
      } catch {
        return networkFailure();
      }
    },

    async issue(input) {
      try {
        const response = await fetchImpl('/api/v1/mcp-tokens', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ name: input.name.trim(), scopes: input.scopes })
        });
        if (response.status === 201) {
          const body = (await response.json()) as IssuedTokenResponse;
          if (!body || typeof body.token !== 'string' || body.token.length === 0) {
            return {
              ok: false,
              offline: false,
              status: response.status,
              authRequired: false,
              message: '토큰 발급 응답을 확인하지 못했습니다. 다시 시도해 주세요.'
            };
          }
          return { ok: true, data: body };
        }
        return failure(response.status);
      } catch {
        return networkFailure();
      }
    },

    async revoke(id) {
      try {
        const response = await fetchImpl(`/api/v1/mcp-tokens/${encodeURIComponent(id)}/revoke`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json().catch(() => ({}))) as {
            id?: string;
            revoked_at?: number;
          };
          return {
            ok: true,
            data: { id: body.id ?? id, revokedAt: body.revoked_at ?? Date.now() }
          };
        }
        return failure(response.status);
      } catch {
        return networkFailure();
      }
    },

    async audit(input) {
      try {
        const query = buildAuditQuery(input);
        const url = query ? `/api/v1/audit?${query}` : '/api/v1/audit';
        const response = await fetchImpl(url, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json()) as Partial<AuditListResult>;
          return {
            ok: true,
            data: {
              items: Array.isArray(body.items) ? body.items : [],
              next_cursor: body.next_cursor ?? null
            }
          };
        }
        return failure(response.status);
      } catch {
        return networkFailure();
      }
    }
  };
}
