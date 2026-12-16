import argon2 from 'argon2';
import { describe, expect, it } from 'vitest';
import { argon2VerifyPassword } from './password.js';

describe('argon2 password verification (E 4절, I 7절)', () => {
  it('verifies a real argon2id PHC hash and rejects a wrong password', async () => {
    const password = 'dims-test-password';
    const hash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 4096,
      timeCost: 1,
      parallelism: 1
    });

    expect(hash.startsWith('$argon2id$')).toBe(true);
    await expect(argon2VerifyPassword(password, hash)).resolves.toBe(true);
    await expect(argon2VerifyPassword('wrong-password', hash)).resolves.toBe(false);
  });
});
