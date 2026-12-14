import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { storeMedia } from '#lib/server/service/media/index.js';
import type { RequestHandler } from './$types.js';

export const POST: RequestHandler = async (event) => {
  const deviceId = (event.locals as { deviceId?: unknown }).deviceId;
  if (typeof deviceId !== 'string' || deviceId.length === 0) {
    return fail('unauthorized', 'session required');
  }

  const body = event.request.body;
  if (!body) {
    return fail('invalid_input', 'request body is required');
  }

  try {
    const result = await storeMedia(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'sync',
        deviceId,
        dataDir: DATA_DIR
      },
      {
        sha256: event.url.searchParams.get('sha256') ?? '',
        originalFilename: event.url.searchParams.get('filename') ?? undefined,
        body
      }
    );
    return Response.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
};
