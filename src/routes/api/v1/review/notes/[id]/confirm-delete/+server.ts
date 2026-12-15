import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { confirmPendingDelete } from '#lib/server/service/review/index.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ locals, params }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const result = confirmPendingDelete(
      { db: getDb(), now: Date.now(), actor: 'ui', deviceId: locals.deviceId },
      params.id
    );
    return Response.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
};
