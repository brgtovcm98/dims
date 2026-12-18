import { describe, expect, it } from 'vitest';
import { offlineResponse } from './offline-response.js';

describe('offlineResponse', () => {
  it('carries security headers on 503 and 504', async () => {
    for (const status of [503, 504] as const) {
      const response = offlineResponse(status, 'x');
      expect(response.status).toBe(status);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('referrer-policy')).toBe('same-origin');
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await response.text()).toBe('x');
    }
  });
});
