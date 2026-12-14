import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { pullQuerySchema } from '#lib/shared/schema/sync.js';
import { pullSync, readLastBackupAt } from '#lib/server/service/sync/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required for sync');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const query = pullQuerySchema.parse(Object.fromEntries(url.searchParams));
    const response = pullSync(
      {
        db: getDb(),
        now: Date.now(),
        deviceId: locals.deviceId,
        lastBackupAt: readLastBackupAt(DATA_DIR)
      },
      query
    );
    return Response.json(response);
  } catch (error) {
    return toErrorResponse(error);
  }
};
