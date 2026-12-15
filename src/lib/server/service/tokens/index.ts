/**
 * MCP Bearer token lifecycle (B `api_token`, E 2·4절, I 5절).
 *
 * The raw token is generated from 256 random bits, returned once by `issue`,
 * and only its SHA-256 hash is stored. Lists and audits never contain the raw
 * token or the hash.
 */
import { desc, eq } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { sha256HexOfText } from '../../../core/ids/sha256.js';
import type { IssuedTokenResponse, TokenSummary } from '../../../shared/schema/tokens.js';
import { apiToken } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import { record as recordAudit } from '../audit/index.js';

export interface IssueTokenInput {
  name: string;
  scopes: string[];
  expiresAt?: number | null;
}

export interface TokensListResult {
  tokens: TokenSummary[];
}

const ALLOWED_SCOPES = new Set(['read', 'write']);

function createRawToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

export function toTokenSummary(row: typeof apiToken.$inferSelect): TokenSummary {
  return {
    id: row.id,
    name: row.name,
    scopes: row.scopes,
    created_at: row.createdAt,
    expires_at: row.expiresAt,
    last_used_at: row.lastUsedAt,
    revoked_at: row.revokedAt
  };
}

function validateInput(input: IssueTokenInput, now: number): { name: string; scopes: string[] } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length === 0 || name.length > 100) {
    throw new DomainError('invalid_input', 'Token name must be 1-100 characters', {
      reason: 'invalid_name'
    });
  }

  if (!Array.isArray(input.scopes) || input.scopes.length === 0) {
    throw new DomainError('invalid_input', 'At least one token scope is required', {
      reason: 'invalid_scopes'
    });
  }
  const scopes = [...new Set(input.scopes)];
  if (scopes.length !== input.scopes.length || scopes.some((scope) => !ALLOWED_SCOPES.has(scope))) {
    throw new DomainError('invalid_input', 'Token scopes must be read and/or write', {
      reason: 'invalid_scopes'
    });
  }

  if (input.expiresAt !== undefined && input.expiresAt !== null) {
    if (!Number.isSafeInteger(input.expiresAt) || input.expiresAt < 0) {
      throw new DomainError('invalid_input', 'Token expiry must be a UTC millisecond timestamp', {
        reason: 'invalid_expires_at'
      });
    }
    if (input.expiresAt <= now) {
      throw new DomainError('invalid_input', 'Token expiry must be in the future', {
        reason: 'invalid_expires_at'
      });
    }
  }

  return { name, scopes };
}

export async function issue(
  ctx: ServiceContext,
  input: IssueTokenInput
): Promise<IssuedTokenResponse> {
  const { name, scopes } = validateInput(input, ctx.now);
  const id = uuidv7(ctx.now);
  const token = createRawToken();
  const tokenHash = await sha256HexOfText(token);
  const expiresAt = input.expiresAt ?? null;

  ctx.db.transaction((tx) => {
    tx.insert(apiToken)
      .values({
        id,
        name,
        tokenHash,
        scopes,
        createdAt: ctx.now,
        expiresAt,
        lastUsedAt: null,
        revokedAt: null
      })
      .run();
    recordAudit(
      tx,
      { now: ctx.now, actor: 'ui', tokenId: null },
      'token_issue',
      [id],
      `token issued (scopes: ${scopes.join(',')})`
    );
  });

  return {
    token,
    id,
    name,
    scopes,
    created_at: ctx.now,
    expires_at: expiresAt,
    last_used_at: null,
    revoked_at: null
  };
}

export function list(ctx: ServiceContext): TokensListResult {
  const rows = ctx.db
    .select()
    .from(apiToken)
    .orderBy(desc(apiToken.createdAt), desc(apiToken.id))
    .all();
  return { tokens: rows.map(toTokenSummary) };
}

export function revoke(ctx: ServiceContext, id: string): TokenSummary {
  const row = ctx.db.select().from(apiToken).where(eq(apiToken.id, id)).get();
  if (!row) {
    throw new DomainError('not_found', `token not found: ${id}`);
  }
  if (row.revokedAt !== null) {
    return toTokenSummary(row);
  }

  return ctx.db.transaction((tx) => {
    tx.update(apiToken).set({ revokedAt: ctx.now }).where(eq(apiToken.id, id)).run();
    recordAudit(
      tx,
      { now: ctx.now, actor: 'ui', tokenId: null },
      'token_revoke',
      [id],
      'token revoked'
    );
    return toTokenSummary({ ...row, revokedAt: ctx.now });
  });
}
