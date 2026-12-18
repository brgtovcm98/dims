/**
 * Password verification (E 4절, I 7절).
 *
 * The only accepted hash source is `ADMIN_PASSWORD_HASH` (a precomputed
 * argon2id PHC string). The verification library is loaded lazily so the rest
 * of the server can build without a hard dependency; the actual npm dependency
 * is listed in the M3 Wave 1 report for the orchestrator to install.
 */
export type PasswordVerifier = (password: string, hash: string) => Promise<boolean>;

interface Argon2Module {
  verify?: (hash: string, password: string) => Promise<boolean>;
  default?: {
    verify?: (hash: string, password: string) => Promise<boolean>;
  };
}

export const ARGON2ID_PREFIX = '$argon2id$';

export function isArgon2idHash(hash: string | null | undefined): boolean {
  return typeof hash === 'string' && hash.startsWith(ARGON2ID_PREFIX);
}

/**
 * `argon2.verify` performs the constant-time comparison inside the native
 * module; the raw password is never logged or stored. Only `$argon2id$` PHC
 * strings are accepted (docs/E 4절); malformed or non-argon2id hashes are
 * rejected before the library is called, without echoing the hash.
 */
export async function argon2VerifyPassword(password: string, hash: string): Promise<boolean> {
  if (!isArgon2idHash(hash)) {
    throw new Error('Unsupported password hash format');
  }

  const moduleName = 'argon2';
  const loaded = (await import(/* @vite-ignore */ moduleName)) as Argon2Module;
  const verify = loaded.verify ?? loaded.default?.verify;

  if (typeof verify !== 'function') {
    throw new Error('argon2 password verifier is not available');
  }

  return verify(hash, password);
}
