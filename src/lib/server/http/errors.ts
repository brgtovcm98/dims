/**
 * Error responses shared by server routes (E 2절, I 2절).
 *
 * Services throw the single `DomainError` from `service/errors.ts`; the
 * route converts it with `toErrorResponse`. Zod failures become
 * `invalid_input` with field paths, and anything else is reported as
 * `internal` without leaking the original message.
 */
import { ZodError } from 'zod';
import {
  DOMAIN_ERROR_STATUS,
  DomainError,
  isDomainError,
  type DomainErrorCode
} from '../service/errors.js';

export { DomainError, isDomainError };
export type { DomainErrorCode };

export function errorBody(
  code: DomainErrorCode,
  message: string,
  details?: Record<string, unknown>
): { error: { code: DomainErrorCode; message: string; details?: Record<string, unknown> } } {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } };
}

function errorResponse(
  status: number,
  code: DomainErrorCode,
  message: string,
  details?: Record<string, unknown>
): Response {
  return Response.json(errorBody(code, message, details), {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

export function fail(
  code: DomainErrorCode,
  message: string,
  details?: Record<string, unknown>
): Response {
  return errorResponse(DOMAIN_ERROR_STATUS[code], code, message, details);
}

/**
 * adapter-node raises a 413 SvelteKitError when BODY_SIZE_LIMIT is exceeded.
 * Identify it by its public status instead of importing SvelteKit internals.
 */
export function isPayloadTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 413
  );
}

export function toErrorResponse(error: unknown): Response {
  if (isDomainError(error)) {
    return errorResponse(error.status, error.code, error.message, error.details);
  }

  if (error instanceof ZodError) {
    const details: Record<string, unknown> = {};
    for (const issue of error.issues) {
      details[issue.path.join('.') || '_'] = issue.message;
    }
    return fail('invalid_input', 'Request validation failed', details);
  }

  if (isPayloadTooLargeError(error)) {
    return fail('payload_too_large', 'Request body exceeds size limit');
  }

  return fail('internal', 'Internal server error');
}
