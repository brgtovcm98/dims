import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { errorCsv } from '#lib/server/service/import/index.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const csv = await errorCsv(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'ui',
        deviceId: locals.deviceId,
        dataDir: DATA_DIR
      },
      params.id
    );
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="import-errors-${params.id}.csv"`
      }
    });
  } catch (error) {
    return toErrorResponse(error);
  }
};
