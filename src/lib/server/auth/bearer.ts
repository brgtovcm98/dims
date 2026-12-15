/**
 * MCP Bearer token verification (E 4절, I 6절).
 *
 * Only the SHA-256 hash is compared; revoked or expired tokens are rejected.
 * `last_used_at` is updated at most once per minute to avoid a write on every
 * MCP request. The raw token is never logged or persisted.
 */
import type { AuthInfo } from '@modelcontextprotocol/server';
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import type { AppDatabase } from '../db/client.js';
import { apiToken } from '../db/schema.js';

export const TOKEN_LAST_USED_THROTTLE_MS = 60_000;

export interface VerifiedToken {
  tokenId: string;
  scopes: string[];
  expiresAt: number | null;
}

export async function verifyBearerToken(
  db: AppDatabase,
  rawToken: string,
  now: number
): Promise<VerifiedToken | null> {
  if (!rawToken) return null;
  const tokenHash = await sha256HexOfText(rawToken);
  const row = db.select().from(apiToken).where(eq(apiToken.tokenHash, tokenHash)).get();
  if (!row || row.revokedAt !== null) return null;
  if (row.expiresAt !== null && row.expiresAt <= now) return null;

  if (row.lastUsedAt === null || now - row.lastUsedAt >= TOKEN_LAST_USED_THROTTLE_MS) {
    db.update(apiToken).set({ lastUsedAt: now }).where(eq(apiToken.id, row.id)).run();
  }

  return {
    tokenId: row.id,
    scopes: row.scopes,
    expiresAt: row.expiresAt
  };
}

export type BearerVerifier = (
  request: Request,
  bearerToken?: string
) => Promise<AuthInfo | undefined>;

export function createBearerVerifier(
  db: AppDatabase,
  now: () => number = Date.now
): BearerVerifier {
  return async (_request, bearerToken) => {
    if (!bearerToken) return undefined;
    const verified = await verifyBearerToken(db, bearerToken, now());
    if (!verified) return undefined;
    return {
      token: bearerToken,
      clientId: verified.tokenId,
      scopes: verified.scopes,
      ...(verified.expiresAt !== null ? { expiresAt: Math.floor(verified.expiresAt / 1000) } : {})
    };
  };
}
