import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { pushSync } from '#lib/server/service/sync/index.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required for sync');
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
    const response = await pushSync(
      { db: getDb(), now: Date.now(), deviceId: locals.deviceId },
      body
    );
    return Response.json(response);
  } catch (error) {
    return toErrorResponse(error);
  }
};
