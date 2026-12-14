import { Readable } from 'node:stream';
import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { DOMAIN_ERROR_STATUS, isDomainError } from '#lib/server/service/errors.js';
import { openMedia } from '#lib/server/service/media/index.js';
import type { RequestHandler } from './$types.js';

function failure(error: unknown): Response {
  if (isDomainError(error)) {
    return Response.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: DOMAIN_ERROR_STATUS[error.code] }
    );
  }
  return Response.json({ error: { code: 'internal', message: 'internal error' } }, { status: 500 });
}

export const GET: RequestHandler = async (event) => {
  const deviceId = (event.locals as { deviceId?: unknown }).deviceId;
  if (typeof deviceId !== 'string' || deviceId.length === 0) {
    return Response.json(
      { error: { code: 'unauthorized', message: 'session required' } },
      { status: 401 }
    );
  }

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
    return failure(error);
  }
};
