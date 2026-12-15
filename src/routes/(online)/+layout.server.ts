/**
 * Online-only route group (H 8절, J 2절, I 2절): require a valid session
 * cookie before rendering. Offline discovery happens in `+layout.svelte` (C7).
 */
import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
  if (!locals.deviceId || locals.deviceRevoked) {
    const next = `${url.pathname}${url.search}`;
    throw redirect(307, `/login?next=${encodeURIComponent(next)}`);
  }
  return {};
};
