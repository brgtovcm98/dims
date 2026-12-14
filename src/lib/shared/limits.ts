/**
 * Protocol constants shared by the server and the sync client (F 4절, I 10절).
 *
 * The push/pull protocol number changes whenever a wire-shape change requires
 * both sides to update together. Clients keep their outbox and show C4 when the
 * server answers `426`.
 */
export const SYNC_PROTOCOL = 2;

/** F 4절: at most 500 operations in one push request. */
export const SYNC_PUSH_MAX_OPS = 500;

/** F 4절: at most 2,000 changed rows in one pull response. */
export const SYNC_PULL_MAX_ROWS = 2_000;

/** F 5절: more than five minutes between client and server time is a warning. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
