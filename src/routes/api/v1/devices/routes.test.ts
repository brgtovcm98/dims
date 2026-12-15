/**
 * Route-level guard tests for the device API (E 4절, F 6절).
 *
 * Services are covered with a temporary SQLite in `service/devices`; these
 * tests only pin the session/revocation gate before the DB is touched.
 */
import { describe, expect, it } from 'vitest';
import { SYNC_PROTOCOL } from '#lib/shared/limits.js';
import { GET as getDevices } from './+server.js';
import { POST as postRevoke } from './[id]/revoke/+server.js';
import { GET as getPull } from '../sync/pull/+server.js';
import { POST as postPush } from '../sync/push/+server.js';

type DeviceEvents = {
  get: Parameters<typeof getDevices>[0];
  revoke: Parameters<typeof postRevoke>[0];
  push: Parameters<typeof postPush>[0];
  pull: Parameters<typeof getPull>[0];
};

function event(locals: App.Locals): DeviceEvents {
  return {
    get: {
      locals,
      url: new URL('http://localhost/api/v1/devices')
    } as unknown as DeviceEvents['get'],
    revoke: {
      locals,
      params: { id: 'device-b' },
      url: new URL('http://localhost/api/v1/devices/device-b/revoke')
    } as unknown as DeviceEvents['revoke'],
    push: {
      locals,
      url: new URL('http://localhost/api/v1/sync/push'),
      request: new Request('http://localhost/api/v1/sync/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      })
    } as unknown as DeviceEvents['push'],
    pull: {
      locals,
      url: new URL(`http://localhost/api/v1/sync/pull?protocol=${SYNC_PROTOCOL}&since=0`)
    } as unknown as DeviceEvents['pull']
  };
}

describe('device API session guard (E 4절)', () => {
  it('answers 401 without a session', async () => {
    const { get, revoke } = event({});

    const listResponse = await getDevices(get);
    expect(listResponse.status).toBe(401);
    expect(await listResponse.json()).toEqual({
      error: { code: 'unauthorized', message: 'A session is required' }
    });

    const revokeResponse = await postRevoke(revoke);
    expect(revokeResponse.status).toBe(401);
  });

  it('answers 403 for a revoked device', async () => {
    const { get, revoke, push, pull } = event({
      sessionId: 'session-1',
      deviceId: 'device-a',
      deviceRevoked: true
    });

    const listResponse = await getDevices(get);
    expect(listResponse.status).toBe(403);
    expect(await listResponse.json()).toEqual({
      error: { code: 'forbidden', message: 'This device was revoked' }
    });

    const revokeResponse = await postRevoke(revoke);
    expect(revokeResponse.status).toBe(403);

    expect((await postPush(push)).status).toBe(403);
    expect((await getPull(pull)).status).toBe(403);
  });
});
