import { getDb } from '#lib/server/db/index.js';
import { readJsonBody } from '#lib/server/http/body.js';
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

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;

  try {
    const response = await pushSync(
      { db: getDb(), now: Date.now(), deviceId: locals.deviceId },
      read.body
    );
    return Response.json(response);
  } catch (error) {
    return toErrorResponse(error);
  }
};
