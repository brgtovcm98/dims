/**
 * Error responses shared by server routes (E 2절, I 2절).
 *
 * Services throw `DomainError`; the route converts it with `toErrorResponse`.
 * Zod failures become `invalid_input` with field paths, and anything else is
 * reported as `internal` without leaking the original message.
 */
import { ZodError } from 'zod';

export type ErrorCode =
  | 'invalid_input'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'gone'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'upgrade_required'
  | 'too_many_requests'
  | 'internal';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  gone: 410,
  payload_too_large: 413,
  unsupported_media_type: 415,
  upgrade_required: 426,
  too_many_requests: 429,
  internal: 500
};

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>
): { error: { code: ErrorCode; message: string; details?: Record<string, unknown> } } {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } };
}

export function fail(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>
): Response {
  return Response.json(errorBody(code, message, details), { status: STATUS_BY_CODE[code] });
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof DomainError) {
    return Response.json(errorBody(error.code, error.message, error.details), {
      status: error.status
    });
  }

  if (error instanceof ZodError) {
    const details: Record<string, unknown> = {};
    for (const issue of error.issues) {
      details[issue.path.join('.') || '_'] = issue.message;
    }
    return fail('invalid_input', 'Request validation failed', details);
  }

  return fail('internal', 'Internal server error');
}
