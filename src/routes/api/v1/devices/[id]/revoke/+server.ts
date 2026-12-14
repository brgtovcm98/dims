import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { revokeDevice } from '#lib/server/service/devices/index.js';
import { deviceIdParamSchema } from '#lib/shared/schema/auth.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ locals, params }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const id = deviceIdParamSchema.parse(params.id);
    const device = revokeDevice(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'ui',
        deviceId: locals.deviceId
      },
      id
    );
    return Response.json({ id: device.id, revoked_at: device.revokedAt });
  } catch (error) {
    return toErrorResponse(error);
  }
};
