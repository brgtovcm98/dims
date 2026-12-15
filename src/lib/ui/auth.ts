/** Login/logout wire contract for P01 (E 4절). t3d owns the server route. */
import type { LoginErrorDetails } from '../shared/schema/auth.js';

export interface LoginAttempt {
  password: string;
  /** The device id stored from a previous session, if any (E 4절). */
  deviceId: string | null;
}

export type LoginOutcome =
  | { ok: true; deviceId: string; redirectTo?: string }
  | {
      ok: false;
      /** E 2절 error code (`unauthorized`, `invalid_input`, ...). */
      code?: string;
      message: string;
      /** Failures still allowed before the lock engages (E 4절). */
      remainingAttempts?: number;
      /**
       * Server-side lockout (E 4절): a locked failure answers 401 with
       * `details.locked`, later attempts answer 429 with
       * `details.retry_after_ms`. Resolved to an absolute timestamp.
       */
      lockedUntil?: number;
      /** True when the request never reached the server. */
      offline: boolean;
    };

export interface LoginTransport {
  login(attempt: LoginAttempt): Promise<LoginOutcome>;
  logout(): Promise<void>;
}

/** E 2절 error envelope: `{ error: { code, message, details } }`. */
interface LoginErrorEnvelope {
  code?: string;
  message?: string;
  details?: LoginErrorDetails;
}

interface LoginResponseBody {
  device_id?: string;
  redirect_to?: string;
  error?: LoginErrorEnvelope;
}

const DEFAULT_MESSAGE = '로그인하지 못했습니다.';
const LOCKED_MESSAGE = '로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.';
const OFFLINE_MESSAGE = '서버에 연결할 수 없습니다.';
const VALIDATION_MESSAGE = '비밀번호를 입력하세요.';
const INVALID_PASSWORD_MESSAGE = '비밀번호가 올바르지 않습니다.';
const LOCK_NOTICE_PREFIX = '5회 연속 실패했습니다.';
const LOCKED_PLACEHOLDER = '비밀번호 입력 잠김';

export function createHttpLoginTransport(
  fetchImpl: typeof fetch = fetch,
  endpoint = '/api/v1/auth/login'
): LoginTransport {
  return {
    async login(attempt) {
      try {
        const payload: { password: string; device_id?: string } = {
          password: attempt.password
        };
        if (attempt.deviceId) payload.device_id = attempt.deviceId;
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(payload)
        });
        const body = (await response.json().catch(() => ({}))) as LoginResponseBody;

        if (response.status === 200 && body.device_id) {
          return {
            ok: true,
            deviceId: body.device_id,
            redirectTo: body.redirect_to
          };
        }

        const details = body.error?.details;
        const retryAfterMs =
          typeof details?.retry_after_ms === 'number' ? details.retry_after_ms : undefined;
        const remainingAttempts =
          typeof details?.remaining_attempts === 'number' &&
          Number.isInteger(details.remaining_attempts) &&
          details.remaining_attempts >= 0
            ? details.remaining_attempts
            : undefined;
        const locked = details?.locked === true || response.status === 429;
        const code =
          typeof body.error?.code === 'string' && body.error.code.length > 0
            ? body.error.code
            : undefined;

        return {
          ok: false,
          ...(code !== undefined ? { code } : {}),
          message:
            body.error?.message ?? (response.status === 429 ? LOCKED_MESSAGE : DEFAULT_MESSAGE),
          ...(remainingAttempts !== undefined ? { remainingAttempts } : {}),
          ...(locked && retryAfterMs !== undefined
            ? { lockedUntil: Date.now() + retryAfterMs }
            : {}),
          offline: false
        };
      } catch {
        return { ok: false, message: OFFLINE_MESSAGE, offline: true };
      }
    },

    async logout() {
      try {
        await fetchImpl('/api/v1/auth/logout', {
          method: 'POST',
          credentials: 'same-origin'
        });
      } catch {
        // Local cleanup still runs when the network is unavailable.
      }
    }
  };
}

const lockTimeFormatter = new Intl.DateTimeFormat('ko-KR', {
  hour: 'numeric',
  minute: '2-digit'
});

/** Local clock time for the lock release notice (H P01). */
export function formatLockTime(timestamp: number): string {
  return lockTimeFormatter.format(new Date(timestamp));
}

export function lockNoticeMessage(lockedUntil: number): string {
  return `${LOCK_NOTICE_PREFIX} ${formatLockTime(lockedUntil)} 이후 다시 시도할 수 있습니다.`;
}

export function lockCountdownLabel(lockedUntil: number, now: number): string {
  const remaining = Math.max(0, lockedUntil - now);
  const minutes = Math.max(1, Math.floor(remaining / 60_000));
  return `${minutes}분 뒤 다시 시도`;
}

export interface LoginLockState {
  locked: boolean;
  inputDisabled: boolean;
  buttonDisabled: boolean;
  placeholder: string | undefined;
  notice: string;
  buttonLabel: string;
}

/** Locked input/button state resolved against an injected clock (H P01). */
export function loginLockState(
  lockedUntil: number | null | undefined,
  now: number
): LoginLockState {
  if (lockedUntil === null || lockedUntil === undefined || now >= lockedUntil) {
    return {
      locked: false,
      inputDisabled: false,
      buttonDisabled: false,
      placeholder: undefined,
      notice: '',
      buttonLabel: '로그인'
    };
  }
  return {
    locked: true,
    inputDisabled: true,
    buttonDisabled: true,
    placeholder: LOCKED_PLACEHOLDER,
    notice: lockNoticeMessage(lockedUntil),
    buttonLabel: lockCountdownLabel(lockedUntil, now)
  };
}

export function loginErrorMessage(outcome: LoginOutcome, now: number = Date.now()): string {
  if (outcome.ok) return '';
  if (outcome.offline) return outcome.message;
  if (outcome.lockedUntil !== undefined && outcome.lockedUntil > now) {
    return lockNoticeMessage(outcome.lockedUntil);
  }
  if (outcome.code === 'invalid_input') return VALIDATION_MESSAGE;
  if (outcome.code === 'unauthorized') {
    if (outcome.remainingAttempts !== undefined) {
      return `${INVALID_PASSWORD_MESSAGE} ${outcome.remainingAttempts}회 더 실패하면 15분 동안 로그인할 수 없습니다.`;
    }
    return INVALID_PASSWORD_MESSAGE;
  }
  return DEFAULT_MESSAGE;
}
