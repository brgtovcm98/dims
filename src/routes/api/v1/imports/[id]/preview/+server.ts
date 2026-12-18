import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { readJsonBody } from '#lib/server/http/body.js';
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

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;

  try {
    const options = importOptionsSchema.parse(read.body);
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
