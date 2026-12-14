import { clearSessionCookie } from '#lib/server/auth/cookie.js';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { logout } from '#lib/server/service/auth/index.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ cookies, locals }) => {
  if (!locals.sessionId) {
    return fail('unauthorized', 'A session is required for logout');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    logout(
      { db: getDb(), now: Date.now(), actor: 'ui', deviceId: locals.deviceId ?? null },
      locals.sessionId
    );
    clearSessionCookie(cookies);
    return Response.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
};
