// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { load as layoutLoad } from './+layout.server.js';
import { load as importLoad } from './import/+page.server.js';

function event(locals: Record<string, unknown>, url = 'http://localhost/import?x=1') {
  return {
    locals,
    url: new URL(url)
  } as unknown as Parameters<typeof layoutLoad>[0];
}

function redirectLocation(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    const value = error as { status?: number; location?: string };
    expect(value.status).toBe(307);
    return value.location ?? null;
  }
}

describe('(online) layout session guard (H 8절, J 2절, I 2절)', () => {
  it('redirects to /login?next= when there is no session or the device is revoked', () => {
    expect(redirectLocation(() => layoutLoad(event({})))).toBe(
      `/login?next=${encodeURIComponent('/import?x=1')}`
    );
    expect(
      redirectLocation(() => layoutLoad(event({ deviceId: 'device-a', deviceRevoked: true })))
    ).toBe(`/login?next=${encodeURIComponent('/import?x=1')}`);
    expect(() => layoutLoad(event({ deviceId: 'device-a', deviceRevoked: false }))).not.toThrow();
    expect(redirectLocation(() => importLoad(event({})))).toBe(
      `/login?next=${encodeURIComponent('/import?x=1')}`
    );
  });

  it('allows the page load with an active session', () => {
    expect(importLoad(event({ deviceId: 'device-a', deviceRevoked: false }))).toEqual({});
  });
});
