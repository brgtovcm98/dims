/**
 * Route-level guard test: the media upload route must reject a revoked device
 * with 403 the same way the sync push/pull routes do (F 6절, F 8.23).
 */
import { describe, expect, it } from 'vitest';
import { POST as postMedia } from './+server.js';

type MediaEvent = Parameters<typeof postMedia>[0];

const SHA = 'a'.repeat(64);

function revokedEvent(url: string, method: 'POST' | 'GET'): MediaEvent {
  return {
    locals: { sessionId: 'session-1', deviceId: 'device-1', deviceRevoked: true },
    url: new URL(url),
    request: new Request(url, { method })
  } as unknown as MediaEvent;
}

describe('media upload route rejects a revoked device (F 6절)', () => {
  it('answers 403 forbidden without touching the body', async () => {
    const response = await postMedia(
      revokedEvent(`http://localhost/api/v1/media?sha256=${SHA}`, 'POST')
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: 'forbidden', message: 'This device was revoked' }
    });
  });
});
