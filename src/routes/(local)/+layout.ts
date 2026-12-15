/**
 * Offline route group (H 8절, J 2절): no SSR and no server load.
 *
 * Until the login screen seeds the local copy, app pages redirect to P01.
 */
import { redirect } from '@sveltejs/kit';
import { browser } from '$app/env';
import { getDimsDB, getSyncState } from '#lib/client/index.js';
import type { LayoutLoad } from './$types';

export const ssr = false;

export const load: LayoutLoad = async ({ url }) => {
  if (!browser) return {};

  const state = await getSyncState(getDimsDB());
  if (!state.device_id) {
    const next = `${url.pathname}${url.search}`;
    throw redirect(307, `/login?next=${encodeURIComponent(next)}`);
  }
  return {};
};
