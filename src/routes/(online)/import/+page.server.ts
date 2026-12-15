/**
 * P06 import page server load (H P06, E 2절 임포트 API).
 *
 * The online layout already guards the session; the page load keeps the same
 * contract for direct server rendering and returns no user data.
 */
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
  if (!locals.deviceId || locals.deviceRevoked) {
    const next = `${url.pathname}${url.search}`;
    throw redirect(307, `/login?next=${encodeURIComponent(next)}`);
  }
  return {};
};
