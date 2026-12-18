/**
 * Responses the service worker builds itself when there is no network and no
 * cached copy. They carry the same hardening headers as server responses
 * (G 6절 보안 헤더 일관성); the CSP is minimal because the body is plain text.
 */
export const OFFLINE_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/plain; charset=utf-8',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin'
};

export function offlineResponse(status: 503 | 504, body: string): Response {
  return new Response(body, { status, headers: OFFLINE_RESPONSE_HEADERS });
}
