/**
 * Security response headers shared by SvelteKit `handle`, the Vite dev server
 * middleware and the adapter-node entry wrapper (G 6절, I 2절).
 *
 * `script-src` only allows same-origin scripts and explicit SHA-256 hashes:
 * SvelteKit's `csp` hash mode adds the app/hydration inline scripts per page,
 * and `APP_THEME_SCRIPT_HASH` covers the static inline theme script in
 * `src/app.html` (verified by a unit test). `style-src` needs
 * `'unsafe-inline'` because `app.html`, `BrandMark` and `HtmlCssEditor` use
 * `style` attributes and `CardView` has a shadow-DOM `<style>` fallback.
 */
export const APP_THEME_SCRIPT_HASH = 'sha256-f8IHIZ+o0q573Prjjo+aYuUSwdHBpXaacEHWMeu663I=';

export const BASE_CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  'default-src': ['self'],
  'base-uri': ['self'],
  'form-action': ['self'],
  'frame-ancestors': ['none'],
  'frame-src': ['none'],
  'object-src': ['none'],
  'img-src': ['self', 'data:', 'blob:'],
  'media-src': ['self', 'blob:'],
  'font-src': ['self'],
  'connect-src': ['self'],
  'worker-src': ['self'],
  'manifest-src': ['self'],
  'style-src': ['self', 'unsafe-inline'],
  'script-src': ['self', APP_THEME_SCRIPT_HASH]
};

/** Vite dev HMR needs WebSocket connections; production `node build` uses the strict policy. */
export const DEV_CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  ...BASE_CSP_DIRECTIVES,
  'connect-src': ['self', 'ws:', 'wss:']
};

const QUOTED_SOURCES = new Set([
  'self',
  'none',
  'unsafe-inline',
  'unsafe-eval',
  'unsafe-hashes',
  'strict-dynamic',
  'wasm-unsafe-eval'
]);

export function serializeCspDirectives(
  directives: Readonly<Record<string, readonly string[]>>
): string {
  return Object.entries(directives)
    .map(([name, values]) =>
      [
        name,
        ...values.map((value) =>
          QUOTED_SOURCES.has(value) || /^(?:sha\d+|nonce)-/.test(value) ? `'${value}'` : value
        )
      ].join(' ')
    )
    .join('; ');
}

export function securityHeadersFor(
  directives: Readonly<Record<string, readonly string[]>> = BASE_CSP_DIRECTIVES
): Record<string, string> {
  return {
    'Content-Security-Policy': serializeCspDirectives(directives),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  };
}

export const BASE_SECURITY_HEADERS = securityHeadersFor(BASE_CSP_DIRECTIVES);
export const DEV_SECURITY_HEADERS = securityHeadersFor(DEV_CSP_DIRECTIVES);
