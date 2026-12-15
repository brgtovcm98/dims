import { DATA_DIR } from '$app/env/private';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { status } from '#lib/server/service/ops/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    return Response.json(status({ dataDir: DATA_DIR }));
  } catch (error) {
    return toErrorResponse(error);
  }
};
