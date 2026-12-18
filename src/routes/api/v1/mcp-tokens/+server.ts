import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { issue, list } from '#lib/server/service/tokens/index.js';
import { issueTokenRequestSchema } from '#lib/shared/schema/tokens.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }
  try {
    return Response.json(
      list({ db: getDb(), now: Date.now(), actor: 'ui', deviceId: locals.deviceId })
    );
  } catch (error) {
    return toErrorResponse(error);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('invalid_input', 'Request body must be valid JSON');
  }

  try {
    const input = issueTokenRequestSchema.parse(body);
    const issued = await issue(
      { db: getDb(), now: Date.now(), actor: 'ui', deviceId: locals.deviceId },
      {
        name: input.name,
        scopes: input.scopes,
        ...(input.expires_at === undefined ? {} : { expiresAt: input.expires_at })
      }
    );
    return Response.json(issued, {
      status: 201,
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch (error) {
    return toErrorResponse(error);
  }
};
