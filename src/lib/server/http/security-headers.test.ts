import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../../../hooks.server.js';
import {
  APP_THEME_SCRIPT_HASH,
  BASE_CSP_DIRECTIVES,
  BASE_SECURITY_HEADERS,
  DEV_CSP_DIRECTIVES,
  DEV_SECURITY_HEADERS,
  serializeCspDirectives
} from './security-headers.js';

type HandleEvent = Parameters<typeof handle>[0]['event'];

function eventFor(path: string): HandleEvent {
  return {
    url: new URL(`http://localhost${path}`),
    request: new Request(`http://localhost${path}`),
    cookies: { get: () => undefined },
    locals: {}
  } as unknown as HandleEvent;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function directiveMap(header: string): Map<string, string> {
  return new Map(
    header.split(';').map((part) => {
      const trimmed = part.trim();
      const separator = trimmed.indexOf(' ');
      return separator === -1
        ? [trimmed, '']
        : [trimmed.slice(0, separator), trimmed.slice(separator + 1)];
    })
  );
}

describe('security headers (G 6절, I 2절)', () => {
  it('matches the app.html inline theme script hash and keeps script-src strict', () => {
    const html = readFileSync(resolve(process.cwd(), 'src/app.html'), 'utf8');
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (script === undefined) throw new Error('app.html inline theme script is missing');
    const expectedHash = `sha256-${createHash('sha256').update(script).digest('base64')}`;
    expect(APP_THEME_SCRIPT_HASH).toBe(expectedHash);

    const directives = directiveMap(BASE_SECURITY_HEADERS['Content-Security-Policy']);
    expect(directives.get('script-src')).toBe(`'self' '${expectedHash}'`);
    expect(directives.get('script-src')).not.toContain('unsafe-inline');
    expect(directives.get('script-src')).not.toContain('unsafe-eval');
    expect(directives.get('style-src')).toBe("'self' 'unsafe-inline'");
    expect(directives.get('img-src')).toBe("'self' data: blob:");
    expect(directives.get('media-src')).toBe("'self' blob:");
    expect(directives.get('font-src')).toBe("'self'");
    expect(directives.get('connect-src')).toBe("'self'");
    expect(directives.get('object-src')).toBe("'none'");
    expect(directives.get('frame-src')).toBe("'none'");
    expect(directives.get('frame-ancestors')).toBe("'none'");
    expect(BASE_SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
    expect(BASE_SECURITY_HEADERS['Referrer-Policy']).toBe('same-origin');
  });

  it('only relaxes connect-src for Vite HMR in dev', () => {
    const dev = directiveMap(DEV_SECURITY_HEADERS['Content-Security-Policy']);
    const production = directiveMap(BASE_SECURITY_HEADERS['Content-Security-Policy']);
    expect(dev.get('connect-src')).toBe("'self' ws: wss:");
    expect(production.get('connect-src')).toBe("'self'");
    expect(dev.get('script-src')).toBe(production.get('script-src'));
    expect(dev.get('style-src')).toBe(production.get('style-src'));
    expect(DEV_CSP_DIRECTIVES['connect-src']).toEqual(['self', 'ws:', 'wss:']);
    expect(serializeCspDirectives(BASE_CSP_DIRECTIVES)).toBe(
      BASE_SECURITY_HEADERS['Content-Security-Policy']
    );
  });

  it('keeps revalidation headers on 304 without adding a page CSP', async () => {
    const revalidated = await handle({
      event: eventFor('/media/' + 'a'.repeat(64)),
      resolve: async () =>
        new Response(undefined, {
          status: 304,
          headers: {
            etag: `"${'a'.repeat(64)}"`,
            'cache-control': 'private, max-age=31536000, immutable'
          }
        })
    });
    expect(revalidated.status).toBe(304);
    expect(revalidated.headers.get('etag')).toBe(`"${'a'.repeat(64)}"`);
    expect(revalidated.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(revalidated.headers.get('x-content-type-options')).toBe('nosniff');
    expect(revalidated.headers.get('referrer-policy')).toBe('same-origin');
    expect(revalidated.headers.get('content-security-policy')).toBeNull();
  });

  it('adds headers to non-page responses and preserves the page CSP from SvelteKit', async () => {
    const pageCsp = "default-src 'self'; script-src 'self' 'sha256-page-hash'";
    const pageResponse = await handle({
      event: eventFor('/'),
      resolve: async () =>
        new Response('<html></html>', {
          headers: { 'content-type': 'text/html', 'content-security-policy': pageCsp }
        })
    });
    expect(pageResponse.headers.get('content-security-policy')).toBe(pageCsp);
    expect(pageResponse.headers.get('x-content-type-options')).toBe('nosniff');
    expect(pageResponse.headers.get('referrer-policy')).toBe('same-origin');
    expect(await pageResponse.text()).toBe('<html></html>');

    for (const path of ['/healthz', '/api/v1/devices', '/mcp', '/service-worker.js']) {
      const apiResponse = await handle({
        event: eventFor(path),
        resolve: async () => Response.json({ ok: true })
      });
      expect(apiResponse.headers.get('content-security-policy')).toBe(
        BASE_SECURITY_HEADERS['Content-Security-Policy']
      );
      expect(apiResponse.headers.get('x-content-type-options')).toBe('nosniff');
      expect(apiResponse.headers.get('referrer-policy')).toBe('same-origin');
      expect(await apiResponse.json()).toEqual({ ok: true });
    }
  });
});
