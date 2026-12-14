/**
 * Session cookie policy (E 4절, I 7절): `dims_session`, HttpOnly, Secure,
 * SameSite=Lax, Path=/, 30-day sliding expiry.
 *
 * The minimal cookie sink keeps this helper usable from SvelteKit routes and
 * from tests without importing SvelteKit types.
 */
import { SESSION_COOKIE } from './session.js';

export interface SessionCookieSink {
  set(
    name: string,
    value: string,
    options: {
      path: string;
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'lax';
      expires: Date;
    }
  ): void;
  delete(name: string, options: { path: string }): void;
}

export function writeSessionCookie(
  cookies: SessionCookieSink,
  token: string,
  expiresAt: number
): void {
  cookies.set(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    expires: new Date(expiresAt)
  });
}

export function clearSessionCookie(cookies: SessionCookieSink): void {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}
