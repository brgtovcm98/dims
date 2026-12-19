// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isRedirect } from '@sveltejs/kit';
import { load } from './+page.js';

describe('P09 note types list redirect (H P09, J 2절)', () => {
  it('redirects /note-types to the settings note types tab with 307', () => {
    try {
      load({} as Parameters<typeof load>[0]);
      throw new Error('expected redirect');
    } catch (thrown) {
      expect(isRedirect(thrown)).toBe(true);
      if (!isRedirect(thrown)) return;
      expect(thrown.status).toBe(307);
      expect(thrown.location).toBe('/settings?tab=types');
    }
  });
});
