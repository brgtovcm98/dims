import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, resolveSessionToken } from '#lib/server/auth/session.js';
import { writeSessionCookie } from '#lib/server/auth/cookie.js';
import { getDb, initializeDatabase } from '#lib/server/db/index.js';

export const init = async () => {
  await initializeDatabase();
};

/**
 * Resolves the session cookie into `locals` for API routes (E 4절, I 2절).
 * A session older than a day is extended to 30 days and the cookie is resent
 * (I 7절 sliding expiry). Route handlers decide 401/403; the hook itself stays
 * free of path policy so `(local)` shell pages keep working without a session.
 */
export const handle: Handle = async ({ event, resolve }) => {
  // /mcp accepts only Bearer tokens (E 3·4절); never resolve a session cookie there.
  const isMcp = event.url.pathname === '/mcp' || event.url.pathname.startsWith('/mcp/');
  const token = isMcp ? undefined : event.cookies.get(SESSION_COOKIE);
  if (token) {
    const resolved = await resolveSessionToken(getDb(), token, Date.now());
    if (resolved) {
      event.locals.sessionId = resolved.sessionId;
      event.locals.deviceId = resolved.deviceId;
      event.locals.deviceRevoked = resolved.deviceRevoked;
      if (resolved.renewed) {
        writeSessionCookie(event.cookies, token, resolved.expiresAt);
      }
    }
  }

  return resolve(event);
};
