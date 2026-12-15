import { getDb } from '#lib/server/db/index.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { list } from '#lib/server/service/audit/index.js';
import { auditListQuerySchema } from '#lib/shared/schema/audit.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const raw: Record<string, string> = {};
    for (const [key, value] of url.searchParams) {
      if (value !== '') raw[key] = value;
    }
    const query = auditListQuerySchema.parse(raw);
    const result = list(
      { db: getDb(), now: Date.now(), actor: 'ui', deviceId: locals.deviceId },
      query
    );
    return Response.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
};
