/**
 * Session resolution for the web/sync API paths (E 4절, I 2·7절).
 *
 * The cookie stores the raw token and only its SHA-256 hash is compared with
 * `session.token_hash`. A session whose `last_seen_at` is more than a day old
 * gets a 30-day sliding extension; `renewed` tells the hook to resend the
 * cookie.
 */
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../core/ids/sha256.js';
import type { AppDatabase } from '../db/client.js';
import { device, session } from '../db/schema.js';

export const SESSION_COOKIE = 'dims_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Only refresh the cookie/expiry when a day has passed (I 7절). */
export const SESSION_RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

export interface ResolvedSession {
  sessionId: string;
  deviceId: string;
  deviceRevoked: boolean;
  expiresAt: number;
  renewed: boolean;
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
      lastSeenAt: session.lastSeenAt,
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

  const shouldRenew = row.revokedAt === null && now - row.lastSeenAt > SESSION_RENEW_AFTER_MS;
  let expiresAt = row.expiresAt;

  if (shouldRenew) {
    expiresAt = now + SESSION_TTL_MS;
    db.update(session)
      .set({ lastSeenAt: now, expiresAt })
      .where(eq(session.id, row.sessionId))
      .run();
  }

  return {
    sessionId: row.sessionId,
    deviceId: row.deviceId,
    deviceRevoked: row.revokedAt !== null,
    expiresAt,
    renewed: shouldRenew
  };
}
