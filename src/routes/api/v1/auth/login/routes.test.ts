import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '#lib/server/db/testing.js';

const state = vi.hoisted(() => ({
  db: null as TestDatabase['db'] | null
}));

vi.mock('$app/env/private', () => ({
  ADMIN_PASSWORD_HASH: '$argon2id$test-only-hash'
}));

vi.mock('#lib/server/auth/password.js', () => ({
  isArgon2idHash: (hash: string | null | undefined) =>
    typeof hash === 'string' && hash.startsWith('$argon2id$'),
  argon2VerifyPassword: async (password: string) => password === 'dims-test-password'
}));

vi.mock('#lib/server/db/index.js', () => ({
  getDb: () => {
    if (!state.db) throw new Error('test database not ready');
    return state.db;
  }
}));

import { POST as postLogin } from './+server.js';

const NOW = 1_700_000_100_000;
let current: TestDatabase;

beforeEach(() => {
  current = createTestDatabase(NOW - 100_000);
  state.db = current.db;
});

afterEach(() => {
  state.db = null;
  current.cleanup();
});

describe('login route (E 2·4절)', () => {
  it('returns device_id with Cache-Control: no-store on success', async () => {
    const calls: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
    const cookies = {
      set(name: string, value: string, options: Record<string, unknown>) {
        calls.push({ name, value, options });
      }
    };
    const response = await postLogin({
      request: new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'dims-test-password' })
      }),
      cookies
    } as unknown as Parameters<typeof postLogin>[0]);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ device_id: expect.any(String) });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'dims_session' });
  });
});
