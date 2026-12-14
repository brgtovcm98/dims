import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, resolveSessionToken } from '#lib/server/auth/session.js';
import { getDb, initializeDatabase } from '#lib/server/db/index.js';

export const init = async () => {
  await initializeDatabase();
};

/**
 * Resolves the session cookie into `locals` for API routes (E 4절, I 2절).
 * Route handlers decide the 401/403 response; the hook stays free of path
 * policy so `(local)` shell pages keep working without a session.
 */
export const handle: Handle = async ({ event, resolve }) => {
  const token = event.cookies.get(SESSION_COOKIE);
  if (token) {
    const resolved = await resolveSessionToken(getDb(), token, Date.now());
    if (resolved) {
      event.locals.sessionId = resolved.sessionId;
      event.locals.deviceId = resolved.deviceId;
      event.locals.deviceRevoked = resolved.deviceRevoked;
    }
  }

  return resolve(event);
};
