import { ADMIN_PASSWORD_HASH } from '$app/env/private';
import { writeSessionCookie } from '#lib/server/auth/cookie.js';
import { loginLockout } from '#lib/server/auth/lockout.js';
import { argon2VerifyPassword } from '#lib/server/auth/password.js';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { login } from '#lib/server/service/auth/index.js';
import { loginRequestSchema } from '#lib/shared/schema/auth.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, cookies }) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail('invalid_input', 'Request body must be valid JSON');
  }

  try {
    const body = loginRequestSchema.parse(raw);
    const result = await login(
      { db: getDb(), now: Date.now(), actor: 'ui' },
      {
        password: body.password,
        deviceId: body.device_id ?? null,
        userAgent: request.headers.get('user-agent')
      },
      {
        passwordHash: ADMIN_PASSWORD_HASH,
        verifyPassword: argon2VerifyPassword,
        lockout: loginLockout
      }
    );

    writeSessionCookie(cookies, result.sessionToken, result.expiresAt);
    return Response.json(
      { device_id: result.deviceId },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
};
