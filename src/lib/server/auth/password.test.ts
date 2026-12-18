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

  it('rejects argon2i and malformed hashes instead of accepting non-argon2id PHC strings', async () => {
    const password = 'dims-test-password';
    const argon2i = await argon2.hash(password, {
      type: argon2.argon2i,
      memoryCost: 4096,
      timeCost: 1,
      parallelism: 1
    });
    expect(argon2i.startsWith('$argon2i$')).toBe(true);
    // The library itself accepts argon2i; the app must not.
    await expect(argon2.verify(argon2i, password)).resolves.toBe(true);

    for (const hash of [argon2i, 'plain-text-password', '$argon2d$v=19$m=4096,t=1,p=1$x$y']) {
      let message = '';
      try {
        await argon2VerifyPassword(password, hash);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toBe('Unsupported password hash format');
      expect(message).not.toContain(hash);
    }
  });
});
