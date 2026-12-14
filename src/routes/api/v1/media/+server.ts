import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { DOMAIN_ERROR_STATUS, isDomainError } from '#lib/server/service/errors.js';
import { storeMedia } from '#lib/server/service/media/index.js';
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

export const POST: RequestHandler = async (event) => {
  const deviceId = (event.locals as { deviceId?: unknown }).deviceId;
  if (typeof deviceId !== 'string' || deviceId.length === 0) {
    return Response.json(
      { error: { code: 'unauthorized', message: 'session required' } },
      { status: 401 }
    );
  }

  const body = event.request.body;
  if (!body) {
    return Response.json(
      { error: { code: 'invalid_input', message: 'request body is required' } },
      { status: 400 }
    );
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
    return failure(error);
  }
};
