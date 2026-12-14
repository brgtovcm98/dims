/**
 * Offline-capable route group (H 8절, F 2절): no SSR, no server load.
 * Data access will go through the local IndexedDB copy from M2 onward.
 */
export const ssr = false;
