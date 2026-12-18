import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { contentLengthExceeds } from '#lib/server/http/body.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { MEDIA_MAX_BYTES, storeMedia } from '#lib/server/service/media/index.js';
import type { RequestHandler } from './$types.js';

export const POST: RequestHandler = async (event) => {
  if (!event.locals.deviceId) {
    return fail('unauthorized', 'session required');
  }
  if (event.locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }
  const deviceId = event.locals.deviceId;

  const body = event.request.body;
  if (!body) {
    return fail('invalid_input', 'request body is required');
  }
  if (contentLengthExceeds(event.request, MEDIA_MAX_BYTES)) {
    return fail('payload_too_large', 'media file exceeds 20MB', { maxBytes: MEDIA_MAX_BYTES });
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
