/**
 * Web login and session lifecycle (E 4절, F 6절, I 7절).
 *
 * Only the argon2id hash from `ADMIN_PASSWORD_HASH` is trusted. A successful
 * login reuses the supplied device id when it exists and is not revoked,
 * otherwise it creates a new device row (F 6절 re-login after expiry/revoke).
 * The raw session token is returned once; the database stores only its hash.
 */
import { eq } from 'drizzle-orm';
import { sha256HexOfText } from '../../../core/ids/sha256.js';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { device, session } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';
import type { LoginLockout } from '../../auth/lockout.js';
import { SESSION_TTL_MS } from '../../auth/session.js';
import { isArgon2idHash, type PasswordVerifier } from '../../auth/password.js';

export interface LoginInput {
  password: string;
  /** Optional `sync_state.device_id` from a previous login (F 6절). */
  deviceId?: string | null;
  userAgent?: string | null;
}

export interface LoginDependencies {
  passwordHash: string | undefined;
  verifyPassword: PasswordVerifier;
  lockout: LoginLockout;
  /** Test seam; production uses a 256-bit random token. */
  createToken?: () => string;
}

export interface LoginResult {
  deviceId: string;
  sessionToken: string;
  expiresAt: number;
  /** True when the supplied device id was still valid and reused. */
  deviceReused: boolean;
}

const IPHONE = /iPhone/i;
const IPAD = /iPad/i;
const ANDROID = /Android/i;
const MAC = /Macintosh|Mac OS X/i;
const WINDOWS = /Windows/i;
const LINUX = /Linux/i;

/** Basic device label from the User-Agent; P07 can rename it later. */
export function defaultDeviceName(userAgent: string | null | undefined): string {
  const value = userAgent ?? '';
  if (IPHONE.test(value)) return 'iPhone';
  if (IPAD.test(value)) return 'iPad';
  if (ANDROID.test(value)) return 'Android';
  if (MAC.test(value)) return 'Mac';
  if (WINDOWS.test(value)) return 'Windows';
  if (LINUX.test(value)) return 'Linux';
  return '기기';
}

function createSessionToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

// Login attempts are serialized per lockout so that the failure count is
// recorded before the next attempt checks it. Without this, a burst of parallel
// wrong passwords would all pass the status check before the first failure lands.
const loginQueues = new WeakMap<object, Promise<unknown>>();

export function login(
  ctx: ServiceContext,
  input: LoginInput,
  deps: LoginDependencies
): Promise<LoginResult> {
  const previous = loginQueues.get(deps.lockout) ?? Promise.resolve();
  const run = previous.then(
    () => loginSerialized(ctx, input, deps),
    () => loginSerialized(ctx, input, deps)
  );
  loginQueues.set(
    deps.lockout,
    run.catch(() => undefined)
  );
  return run;
}

async function loginSerialized(
  ctx: ServiceContext,
  input: LoginInput,
  deps: LoginDependencies
): Promise<LoginResult> {
  const status = deps.lockout.status(ctx.now);
  if (status.locked) {
    throw new DomainError('too_many_requests', 'Too many login attempts', {
      retry_after_ms: status.retryAfterMs
    });
  }

  if (!deps.passwordHash || !isArgon2idHash(deps.passwordHash)) {
    throw new DomainError('internal', 'Login is unavailable');
  }

  let valid: boolean;
  try {
    valid = await deps.verifyPassword(input.password, deps.passwordHash);
  } catch {
    throw new DomainError('internal', 'Login is unavailable');
  }
  if (!valid) {
    const failure = deps.lockout.recordFailure(ctx.now);
    throw new DomainError('unauthorized', 'Invalid password', {
      reason: 'invalid_credentials',
      remaining_attempts: deps.lockout.remainingAttempts(ctx.now),
      locked: failure.locked,
      ...(failure.locked ? { retry_after_ms: failure.retryAfterMs } : {})
    });
  }

  deps.lockout.recordSuccess();

  const token = deps.createToken?.() ?? createSessionToken();
  const tokenHash = await sha256HexOfText(token);
  const expiresAt = ctx.now + SESSION_TTL_MS;

  return ctx.db.transaction((tx) => {
    let deviceId: string | null = null;
    let deviceReused = false;

    if (input.deviceId) {
      const existing = tx.select().from(device).where(eq(device.id, input.deviceId)).get();
      if (existing && existing.revokedAt === null) {
        deviceId = existing.id;
        deviceReused = true;
      }
    }

    if (!deviceId) {
      deviceId = uuidv7(ctx.now);
      tx.insert(device)
        .values({
          id: deviceId,
          name: defaultDeviceName(input.userAgent),
          userAgent: input.userAgent ?? null,
          lastSyncAt: null,
          lastServerSeq: 0,
          lastAppliedSeq: 0,
          clockOffsetMs: 0,
          revokedAt: null
        })
        .run();
    }

    tx.insert(session)
      .values({
        id: uuidv7(ctx.now),
        tokenHash,
        deviceId,
        createdAt: ctx.now,
        expiresAt,
        lastSeenAt: ctx.now
      })
      .run();

    return { deviceId, sessionToken: token, expiresAt, deviceReused };
  });
}

/** Deletes the server session; the device row stays for future re-login. */
export function logout(ctx: ServiceContext, sessionId: string): void {
  ctx.db.delete(session).where(eq(session.id, sessionId)).run();
}
