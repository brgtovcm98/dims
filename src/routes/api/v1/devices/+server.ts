import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { listDevices } from '#lib/server/service/devices/index.js';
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
      listDevices(
        {
          db: getDb(),
          now: Date.now(),
          actor: 'ui',
          deviceId: locals.deviceId
        },
        locals.deviceId
      )
    );
  } catch (error) {
    return toErrorResponse(error);
  }
};
