/**
 * Request body helpers shared by server routes (D 5절, E 2절, I 2절).
 *
 * adapter-node wraps the Node request stream in a Web ReadableStream whose
 * `cancel()` destroys the socket. Route limits must therefore not call
 * `reader.cancel()` while a response is still to be delivered: they drain and
 * discard the remaining bytes instead. The adapter itself also drains an
 * unread body after the response finishes, so an early Content-Length rejection
 * stays on a usable connection.
 */
import { fail, isPayloadTooLargeError } from './errors.js';

/** True when a valid Content-Length header exceeds the route's byte limit. */
export function contentLengthExceeds(request: Request, maxBytes: number): boolean {
  const header = request.headers.get('content-length');
  if (header === null) return false;
  const length = Number(header);
  return Number.isFinite(length) && length > maxBytes;
}

/**
 * Reads a JSON request body while keeping the E 2절 error contract:
 * adapter-node's 413 becomes `payload_too_large`, other parse failures stay
 * `invalid_input` with `Request body must be valid JSON`.
 */
export async function readJsonBody(
  request: Request
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, body: await request.json() };
  } catch (error) {
    if (isPayloadTooLargeError(error)) {
      return { ok: false, response: fail('payload_too_large', 'Request body exceeds size limit') };
    }
    return { ok: false, response: fail('invalid_input', 'Request body must be valid JSON') };
  }
}

/**
 * Reads and discards the rest of a request stream without accumulating it in
 * memory. Errors from the stream itself (for example adapter-node's 413 once
 * BODY_SIZE_LIMIT is reached) are ignored because the caller is already
 * returning its own payload_too_large response.
 */
export async function drainStream(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) return;
    }
  } catch {
    // The stream may already have errored at the adapter body limit.
  }
}
