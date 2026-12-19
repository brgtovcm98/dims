/**
 * Build the query/hash suffix for an internal path. Pass it inside
 * `$app/paths.resolve()` so route IDs stay type-checked and the
 * `svelte/no-navigation-without-resolve` rule can see the `resolve()` call.
 */
export type QueryValue = string | number | boolean | null | undefined;

export interface HrefSuffixOptions {
  query?: Record<string, QueryValue>;
  hash?: string;
}

export type HrefSuffix = '' | `?${string}` | `#${string}`;

export function hrefSuffix(options: HrefSuffixOptions = {}): HrefSuffix {
  const search = Object.entries(options.query ?? {})
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  const fragment = options.hash?.replace(/^#/, '');
  if (search) return `?${search}${fragment ? `#${fragment}` : ''}`;
  if (fragment) return `#${fragment}`;
  return '';
}

/**
 * Converts a resolved internal href (including query and hash) into the
 * pathname form expected by `$app/paths.resolve()`: no leading slash.
 */
export function pathnameForResolve(href: string): string {
  return href.startsWith('/') ? href.slice(1) : href;
}

/** P07 `노트 유형` tab (P09 list), H P09 · J 2절. */
export const SETTINGS_TYPES_PATH = '/settings?tab=types';
