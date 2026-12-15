import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { preview } from '#lib/server/service/import/index.js';
import { importOptionsSchema } from '#lib/shared/schema/import.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, params, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail('invalid_input', 'Request body must be valid JSON');
  }

  try {
    const options = importOptionsSchema.parse(raw);
    const result = await preview(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'ui',
        deviceId: locals.deviceId,
        dataDir: DATA_DIR
      },
      params.id,
      options
    );
    return Response.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
};
