import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import adapter from '@sveltejs/adapter-node';
import type { Adapter } from '@sveltejs/kit';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import {
  BASE_CSP_DIRECTIVES,
  BASE_SECURITY_HEADERS,
  DEV_CSP_DIRECTIVES,
  DEV_SECURITY_HEADERS
} from './src/lib/server/http/security-headers.js';

const OUT_DIR = 'build';
type SvelteKitOptions = Parameters<typeof sveltekit>[0];
type CspDirectives = NonNullable<NonNullable<SvelteKitOptions>['csp']>['directives'];

function asCspDirectives(directives: Readonly<Record<string, readonly string[]>>): CspDirectives {
  return Object.fromEntries(
    Object.entries(directives).map(([name, values]) => [name, [...values]])
  ) as CspDirectives;
}

/**
 * Production static assets are served by adapter-node before SvelteKit hooks
 * run. Patch Node's `ServerResponse.writeHead` before adapter-node starts
 * listening so every response (HTML, API, static asset, worker, redirect, 304)
 * gets the same headers, while SvelteKit's page CSP header is left intact.
 */
function securityHeadersAdapter(): Adapter {
  const nodeAdapter = adapter({ out: OUT_DIR });
  return {
    name: 'dims-adapter-node',
    supports: nodeAdapter.supports,
    vite: nodeAdapter.vite,
    async adapt(builder) {
      await nodeAdapter.adapt(builder);
      const entry = `import http from 'node:http';

const SECURITY_HEADERS = ${JSON.stringify(BASE_SECURITY_HEADERS, null, 2)};
const writeHead = http.ServerResponse.prototype.writeHead;
http.ServerResponse.prototype.writeHead = function (...args) {
  const status = typeof args[0] === 'number' ? args[0] : this.statusCode;
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (status === 304 && name === 'Content-Security-Policy') continue;
    if (!this.hasHeader(name)) this.setHeader(name, value);
  }
  return writeHead.apply(this, args);
};

const adapter = await import('./server/adapter-index.js');
export const { host, path, port, server } = adapter;
`;
      writeFileSync(resolve(process.cwd(), OUT_DIR, 'index.js'), entry);
    }
  };
}

function securityHeadersPlugin(dev: boolean): Plugin {
  const headers = dev ? DEV_SECURITY_HEADERS : BASE_SECURITY_HEADERS;
  const middleware = (
    _req: unknown,
    res: { hasHeader(name: string): boolean; setHeader(name: string, value: string): void },
    next: () => void
  ): void => {
    for (const [name, value] of Object.entries(headers)) {
      if (name === 'Content-Security-Policy' && res.hasHeader(name)) continue;
      res.setHeader(name, value);
    }
    next();
  };
  return {
    name: 'dims-security-headers',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    }
  };
}

export default defineConfig(({ command }) => {
  const dev = command === 'serve';
  const buildVersion = process.env.DIMS_BUILD_VERSION?.trim();
  return {
    plugins: [
      securityHeadersPlugin(dev),
      sveltekit({
        // Fixed only for tests that compare two builds (J 11절); production
        // keeps SvelteKit's default timestamp version.
        ...(buildVersion ? { version: { name: buildVersion } } : {}),
        adapter: securityHeadersAdapter(),
        // The service worker serves one cached shell for nested (local) paths;
        // root-relative build asset URLs keep the shell portable (J 11절).
        paths: { relative: false },
        csp: {
          mode: 'hash',
          directives: asCspDirectives(dev ? DEV_CSP_DIRECTIVES : BASE_CSP_DIRECTIVES)
        }
      })
    ]
  };
});
