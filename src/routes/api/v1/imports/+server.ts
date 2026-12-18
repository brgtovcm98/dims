import { DATA_DIR } from '$app/env/private';
import { getDb } from '#lib/server/db/index.js';
import { contentLengthExceeds } from '#lib/server/http/body.js';
import { fail, toErrorResponse } from '#lib/server/http/errors.js';
import { upload } from '#lib/server/service/import/index.js';
import { importUploadQuerySchema, validateImportFilename } from '#lib/shared/schema/import.js';
import { IMPORT_MAX_BYTES } from '#lib/shared/limits.js';
import { DomainError } from '#lib/server/service/errors.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, locals }) => {
  if (!locals.deviceId) {
    return fail('unauthorized', 'A session is required');
  }
  if (locals.deviceRevoked) {
    return fail('forbidden', 'This device was revoked');
  }

  try {
    const query = importUploadQuerySchema.parse(Object.fromEntries(url.searchParams));
    const filenameCheck = validateImportFilename(query.filename);
    if (!filenameCheck.ok) {
      throw new DomainError(
        'invalid_input',
        filenameCheck.message,
        filenameCheck.details,
        filenameCheck.status
      );
    }
    if (contentLengthExceeds(request, IMPORT_MAX_BYTES)) {
      return fail('payload_too_large', 'import file exceeds 10MB', {
        reason: 'bytes',
        max_bytes: IMPORT_MAX_BYTES
      });
    }
    if (!request.body) {
      return fail('invalid_input', 'request body is required');
    }
    const result = await upload(
      {
        db: getDb(),
        now: Date.now(),
        actor: 'ui',
        deviceId: locals.deviceId,
        dataDir: DATA_DIR
      },
      {
        body: request.body,
        filename: query.filename,
        delimiter: query.delimiter,
        has_header: query.has_header
      }
    );
    return Response.json(result, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
};
