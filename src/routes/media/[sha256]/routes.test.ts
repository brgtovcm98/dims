/**
 * Route-level guard test: the media download route must reject a revoked
 * device with 403 the same way the sync push/pull routes do (F 6절, F 8.23).
 */
import { describe, expect, it } from 'vitest';
import { GET as getMedia } from './+server.js';

type MediaEvent = Parameters<typeof getMedia>[0];

function revokedEvent(url: string, method: 'POST' | 'GET'): MediaEvent {
  return {
    locals: { sessionId: 'session-1', deviceId: 'device-1', deviceRevoked: true },
    url: new URL(url),
    request: new Request(url, { method })
  } as unknown as MediaEvent;
}

describe('media download route rejects a revoked device (F 6절)', () => {
  it('answers 403 forbidden', async () => {
    const sha = 'b'.repeat(64);
    const response = await getMedia(revokedEvent(`http://localhost/media/${sha}`, 'GET'));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: 'forbidden', message: 'This device was revoked' }
    });
  });
});
