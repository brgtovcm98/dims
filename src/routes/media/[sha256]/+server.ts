import { Readable } from 'node:stream';
import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { openMedia } from '#lib/server/service/media/index.js';
import type { RequestHandler } from './$types.js';

export const GET: RequestHandler = async (event) => {
  if (!event.locals.deviceId) {
    return fail('unauthorized', 'session required');
  }
  if (event.locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }
  const deviceId = event.locals.deviceId;

  try {
    const result = await openMedia(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'sync',
        deviceId,
        dataDir: DATA_DIR
      },
      event.params.sha256,
      event.request.headers.get('range')
    );

    if (result.status === 416 || !result.stream) {
      return new Response(null, { status: result.status, headers: result.headers });
    }

    return new Response(Readable.toWeb(result.stream) as unknown as BodyInit, {
      status: result.status,
      headers: result.headers
    });
  } catch (error) {
    return toErrorResponse(error);
  }
};
