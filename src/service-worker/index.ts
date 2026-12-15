/**
 * Dims app-shell service worker (F 2절, J 11절, G 4절).
 *
 * Precaches build assets, static assets and the (local) HTML shell. API,
 * MCP, media and non-GET requests are left untouched. It never calls
 * skipWaiting automatically: the C2 banner asks the user, then posts
 * `{ type: 'SKIP_WAITING' }`.
 */
import { self as sw } from '$app/service-worker';
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';

const CACHE_PREFIX = 'dims-shell-';
const CACHE_NAME = `${CACHE_PREFIX}${version}`;
const SHELL_PATH = '/';
const SHELL_KEY = new URL('/__dims_shell__', sw.location.origin).href;

function toUrl(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

const immutablePaths = immutable.map((entry) => toUrl(entry.path));
const assetPaths = assets.map((entry) => toUrl(entry.path));
const PRECACHE_URLS = [...new Set([...immutablePaths, ...assetPaths])];
const PRECACHE_PATHS = new Set(
  PRECACHE_URLS.map((url) => new URL(url, sw.location.origin).pathname)
);

const LOCAL_PREFIXES = ['/notes', '/note-types', '/study', '/settings'];

function isLocalPath(pathname: string): boolean {
  if (pathname === '/') return true;
  return LOCAL_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isBypassed(pathname: string): boolean {
  if (pathname === '/mcp' || pathname.startsWith('/mcp/')) return true;
  if (pathname === '/api' || pathname.startsWith('/api/')) return true;
  if (pathname === '/media' || pathname.startsWith('/media/')) return true;
  return false;
}

async function cachedShell(): Promise<Response | undefined> {
  const cache = await caches.open(CACHE_NAME);
  return cache.match(SHELL_KEY);
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      if (PRECACHE_URLS.length > 0) await cache.addAll(PRECACHE_URLS);
      const shell = await fetch(SHELL_PATH, { cache: 'reload' });
      if (!shell.ok) throw new Error(`shell precache failed: HTTP ${shell.status}`);
      await cache.put(SHELL_KEY, shell);
    })()
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })()
  );
});

async function handleNavigation(request: Request, url: URL): Promise<Response> {
  if (isLocalPath(url.pathname)) {
    const shell = await cachedShell();
    if (shell) return shell;
    try {
      return await fetch(request);
    } catch {
      return new Response('오프라인 상태입니다.', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      });
    }
  }

  // (online) routes and /login try the network first; when offline return the
  // cached shell so the client can render C7 (J 11절).
  try {
    return await fetch(request);
  } catch {
    const shell = await cachedShell();
    if (shell) return shell;
    return new Response('오프라인 상태입니다.', {
      status: 503,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }
}

async function handleAsset(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('', { status: 504 });
  }
}

sw.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;
  if (isBypassed(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  if (PRECACHE_PATHS.has(url.pathname) || url.pathname.startsWith('/_app/immutable/')) {
    event.respondWith(handleAsset(request));
  }
});

sw.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown } | null | undefined;
  if (data && typeof data === 'object' && data.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
  }
});
