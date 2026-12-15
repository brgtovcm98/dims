/**
 * Protocol constants shared by the server and the sync client (F 4절, I 10절).
 *
 * The push/pull protocol number changes whenever a wire-shape change requires
 * both sides to update together. Clients keep their outbox and show C4 when the
 * server answers `426`.
 */
export const SYNC_PROTOCOL = 3;

/** F 4절: at most 500 operations in one push request. */
export const SYNC_PUSH_MAX_OPS = 500;

/** F 4절: at most 2,000 changed rows in one pull response. */
export const SYNC_PULL_MAX_ROWS = 2_000;

/** F 5절: more than five minutes between client and server time is a warning. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** D 5절: CSV/TSV import file size limit (10MB). */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** D 5절: CSV/TSV import row limit (50,000 data rows). */
export const IMPORT_MAX_ROWS = 50_000;

/** E 2절 보안·한도: maximum columns per imported row. */
export const IMPORT_MAX_COLUMNS = 500;

/** D 5절: maximum empty logical records (middle or trailing blank flood guard). */
export const IMPORT_MAX_EMPTY_ROWS = 10_000;

/** E 2절 보안·한도: maximum upload filename length. */
export const IMPORT_FILENAME_MAX_LENGTH = 255;

/** D 5절/E 2절: preview and upload sample rows. */
export const IMPORT_SAMPLE_ROWS = 20;

/** D 5절: delimiter auto-detection window. */
export const IMPORT_DETECT_ROWS = 20;
