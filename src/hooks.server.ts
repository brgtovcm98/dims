import { DATA_DIR } from '$app/env/private';
import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, resolveSessionToken } from '#lib/server/auth/session.js';
import { writeSessionCookie } from '#lib/server/auth/cookie.js';
import { getDb, initializeDatabase } from '#lib/server/db/index.js';
import { BASE_SECURITY_HEADERS, DEV_SECURITY_HEADERS } from '#lib/server/http/security-headers.js';
import { startJobSchedulerOnce } from '#lib/server/jobs/scheduler.js';

export const init = async () => {
  const opened = await initializeDatabase();
  startJobSchedulerOnce(opened, DATA_DIR);
};

const securityHeaders =
  process.env.NODE_ENV === 'development' ? DEV_SECURITY_HEADERS : BASE_SECURITY_HEADERS;

/**
 * Applies response security headers without replacing a page's SvelteKit CSP
 * (which carries per-page inline script hashes). Non-page responses (JSON API,
 * `/mcp`, `/healthz`) get the base policy.
 */
function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  let changed = false;
  for (const [name, value] of Object.entries(securityHeaders)) {
    if (name === 'Content-Security-Policy') {
      if (headers.has(name)) continue;
      // A 304 revalidation must keep the browser's cached page CSP with its
      // per-page inline script hashes instead of replacing it with the base one.
      if (response.status === 304) continue;
    }
    if (headers.get(name) !== value) {
      headers.set(name, value);
      changed = true;
    }
  }
  if (!changed) return response;
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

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

  return withSecurityHeaders(await resolve(event));
};
