import { redirect } from '@sveltejs/kit';
import { SETTINGS_TYPES_PATH } from '#lib/ui/paths.js';
import type { PageLoad } from './$types';

export const load: PageLoad = () => {
  throw redirect(307, SETTINGS_TYPES_PATH);
};
