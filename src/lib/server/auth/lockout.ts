/**
 * Global login lockout (E 4절, I 7절).
 *
 * Five failures inside 15 minutes lock every new login for 15 minutes. The
 * state is process memory only and resets on restart; already issued sessions
 * are not affected. A locked-out attempt is rejected before password checking.
 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

export interface LockoutStatus {
  locked: boolean;
  retryAfterMs: number;
}

export class LoginLockout {
  private failures: number[] = [];
  private lockedUntil = 0;

  constructor(
    private readonly windowMs = LOGIN_WINDOW_MS,
    private readonly maxFailures = LOGIN_MAX_FAILURES,
    private readonly lockMs = LOGIN_LOCK_MS
  ) {}

  private prune(now: number): void {
    this.failures = this.failures.filter((at) => now - at < this.windowMs);
  }

  status(now: number): LockoutStatus {
    this.prune(now);
    if (this.lockedUntil > now) {
      return { locked: true, retryAfterMs: this.lockedUntil - now };
    }
    if (this.failures.length >= this.maxFailures) {
      // Reaching the threshold always arms the lock. This branch is mainly for
      // a clock moving backwards between two calls in tests.
      this.lockedUntil = now + this.lockMs;
      return { locked: true, retryAfterMs: this.lockMs };
    }
    return { locked: false, retryAfterMs: 0 };
  }

  recordFailure(now: number): LockoutStatus {
    this.prune(now);
    this.failures.push(now);
    if (this.failures.length >= this.maxFailures) {
      this.lockedUntil = now + this.lockMs;
    }
    return this.status(now);
  }

  /** Failures still allowed before the lock engages (E 4절). */
  remainingAttempts(now: number): number {
    this.prune(now);
    if (this.lockedUntil > now) return 0;
    return Math.max(0, this.maxFailures - this.failures.length);
  }

  recordSuccess(): void {
    this.failures = [];
    this.lockedUntil = 0;
  }

  /** For tests only. */
  reset(): void {
    this.recordSuccess();
  }
}

/** Process-wide lockout used by the login route (single user, single process). */
export const loginLockout = new LoginLockout();
