/** Login/logout wire contract for P01 (E 4절). t3d owns the server route. */
export interface LoginAttempt {
  password: string;
  /** The device id stored from a previous session, if any (E 4절). */
  deviceId: string | null;
}

export type LoginOutcome =
  | { ok: true; deviceId: string; redirectTo?: string }
  | {
      ok: false;
      message: string;
      /**
       * Server-side lockout (E 4절): the fifth failure answers 401 with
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
  details?: { locked?: boolean; retry_after_ms?: number };
}

interface LoginResponseBody {
  device_id?: string;
  redirect_to?: string;
  error?: LoginErrorEnvelope;
}

const DEFAULT_MESSAGE = '로그인하지 못했습니다.';
const LOCKED_MESSAGE = '로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.';
const OFFLINE_MESSAGE = '서버에 연결할 수 없습니다.';

export function createHttpLoginTransport(
  fetchImpl: typeof fetch = fetch,
  endpoint = '/api/v1/auth/login'
): LoginTransport {
  return {
    async login(attempt) {
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            password: attempt.password,
            device_id: attempt.deviceId
          })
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
        const locked = details?.locked === true || response.status === 429;

        return {
          ok: false,
          message:
            body.error?.message ?? (response.status === 429 ? LOCKED_MESSAGE : DEFAULT_MESSAGE),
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

export function loginErrorMessage(outcome: LoginOutcome): string {
  if (outcome.ok) return '';
  if (outcome.lockedUntil) {
    return '로그인 5회 실패로 잠겼습니다. 15분 뒤 다시 시도하세요.';
  }
  return outcome.message;
}
