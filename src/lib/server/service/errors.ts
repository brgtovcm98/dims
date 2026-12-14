/**
 * Service-layer errors (I 2절).
 *
 * Services throw `DomainError` with a stable code; HTTP routes map it to the
 * `{ error: { code, message, details } }` body and status. The sync push
 * handler can also translate `conflict`/`invalid_input` into `rejected`.
 */

export type DomainErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'conflict'
  | 'forbidden'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'internal';

export const DOMAIN_ERROR_STATUS: Record<DomainErrorCode, number> = {
  invalid_input: 400,
  not_found: 404,
  conflict: 409,
  forbidden: 403,
  payload_too_large: 413,
  unsupported_media_type: 415,
  internal: 500
};

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: unknown;

  constructor(code: DomainErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
