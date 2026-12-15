/**
 * Service-layer errors (I 2절).
 *
 * Services throw `DomainError` with a stable code; `DOMAIN_ERROR_STATUS` is
 * the single code → HTTP status map. HTTP routes convert the error with
 * `http/errors.ts` (`toErrorResponse`), which also maps zod failures to
 * `invalid_input`. The sync push handler can translate `conflict` /
 * `invalid_input` into `rejected`.
 */

export type DomainErrorCode =
  | 'invalid_input'
  | 'unauthorized'
  | 'not_found'
  | 'conflict'
  | 'forbidden'
  | 'gone'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'upgrade_required'
  | 'too_many_requests'
  | 'internal';

export const DOMAIN_ERROR_STATUS: Record<DomainErrorCode, number> = {
  invalid_input: 400,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  forbidden: 403,
  gone: 410,
  payload_too_large: 413,
  unsupported_media_type: 415,
  upgrade_required: 426,
  too_many_requests: 429,
  internal: 500
};

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  /** HTTP status from `DOMAIN_ERROR_STATUS`, so tests and entrypoints agree. */
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: DomainErrorCode,
    message: string,
    details?: Record<string, unknown>,
    status?: number
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.status = status ?? DOMAIN_ERROR_STATUS[code];
    this.details = details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
