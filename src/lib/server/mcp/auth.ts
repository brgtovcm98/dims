import type { AuthInfo } from '@modelcontextprotocol/server';
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import type { AppDatabase } from '../db/client.js';
import { apiToken } from '../db/schema.js';

export type BearerVerifier = (
  request: Request,
  bearerToken?: string
) => Promise<AuthInfo | undefined>;

/**
 * Verifies an MCP Bearer token against `api_token` (E 3~4절, I 6절).
 * Only the SHA-256 hash is compared; the original token is never logged.
 */
export function createBearerVerifier(
  db: AppDatabase,
  now: () => number = Date.now
): BearerVerifier {
  return async (_request, bearerToken) => {
    if (!bearerToken) {
      return undefined;
    }

    const tokenHash = await sha256HexOfText(bearerToken);
    const row = db.select().from(apiToken).where(eq(apiToken.tokenHash, tokenHash)).get();

    if (!row || row.revokedAt !== null) {
      return undefined;
    }

    if (row.expiresAt !== null && row.expiresAt <= now()) {
      return undefined;
    }

    return {
      token: bearerToken,
      clientId: row.id,
      scopes: row.scopes
    };
  };
}
