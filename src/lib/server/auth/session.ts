/**
 * Session resolution for the web/sync API paths (E 4절, I 2절).
 *
 * M2 only needs to identify the session's device for `/api/v1/sync/*`; login,
 * sliding expiry and lockout stay in M5. The cookie stores the raw token and
 * only its SHA-256 hash is compared with `session.token_hash`.
 */
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import type { AppDatabase } from '../db/client.js';
import { device, session } from '../db/schema.js';

export const SESSION_COOKIE = 'dims_session';

export interface ResolvedSession {
  sessionId: string;
  deviceId: string;
  deviceRevoked: boolean;
}

export async function resolveSessionToken(
  db: AppDatabase,
  token: string,
  now: number
): Promise<ResolvedSession | null> {
  const tokenHash = await sha256HexOfText(token);
  const row = db
    .select({
      sessionId: session.id,
      expiresAt: session.expiresAt,
      deviceId: device.id,
      revokedAt: device.revokedAt
    })
    .from(session)
    .innerJoin(device, eq(session.deviceId, device.id))
    .where(eq(session.tokenHash, tokenHash))
    .get();

  if (!row || row.expiresAt <= now) {
    return null;
  }

  return {
    sessionId: row.sessionId,
    deviceId: row.deviceId,
    deviceRevoked: row.revokedAt !== null
  };
}
