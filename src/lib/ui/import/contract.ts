/**
 * P06 import API contract (E 2절 "임포트 API", D 5절).
 *
 * The online import screen talks to `/api/v1/imports*` with the session cookie.
 * `fetch` is injectable so the client can be tested with contract-shaped fake
 * responses before the server routes are merged.
 */

export type Delimiter = 'tab' | 'comma' | 'semicolon' | 'pipe';
export type DelimiterChoice = 'auto' | Delimiter;
export type DuplicateMode = 'skip' | 'add';

export type ColumnMap = { kind: 'field'; field_id: string } | { kind: 'tags' } | { kind: 'ignore' };

export interface ImportOptions {
  delimiter: DelimiterChoice;
  has_header: boolean;
  notetype_id: string;
  version_id: string;
  deck_id: string;
  tags: string[];
  mapping: ColumnMap[];
  duplicate: DuplicateMode;
}

export interface ImportColumn {
  index: number;
  header: string | null;
}

export interface UploadResult {
  id: string;
  filename: string;
  delimiter: Delimiter;
  has_header: boolean;
  row_count: number;
  columns: ImportColumn[];
  sample_rows: string[][];
  notetype_id: string;
  version_id: string;
  suggested_mapping: ColumnMap[];
}

export interface PreviewRowError {
  field_id: string | null;
  reason: string;
}

export interface PreviewRow {
  row_number: number;
  fields: Record<string, string>;
  tags: string[];
  action: 'add' | 'skip' | 'error';
  cards: number;
  warnings: string[];
  errors: PreviewRowError[];
}

export interface PreviewTotals {
  notes_to_add: number;
  cards_to_create: number;
  skipped: number;
  errors: number;
  warnings: number;
}

export interface PreviewResult {
  id: string;
  delimiter: Delimiter;
  has_header: boolean;
  row_count: number;
  columns: ImportColumn[];
  sample_rows: string[][];
  version_id: string;
  rows: PreviewRow[];
  totals: PreviewTotals;
}

export interface RunSummary {
  notes_added: number;
  cards_created: number;
  skipped: number;
  errors: number;
}

export interface RunResult {
  id: string;
  status: 'done';
  summary: RunSummary;
  error_count: number;
}

export interface UploadInput {
  file: Blob | ArrayBuffer;
  filename: string;
  delimiter: DelimiterChoice;
  hasHeader: boolean;
}

export interface ImportApi {
  upload(input: UploadInput): Promise<UploadResult>;
  preview(id: string, options: ImportOptions): Promise<PreviewResult>;
  run(id: string, options: ImportOptions): Promise<RunResult>;
  errorsCsvUrl(id: string): string;
}

export interface ImportApiErrorInit {
  status: number;
  code?: string;
  message: string;
  details?: Record<string, unknown>;
  offline?: boolean;
}

/** Normalized error for HTTP, contract and network failures. */
export class ImportApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, unknown>;
  readonly offline: boolean;

  constructor(init: ImportApiErrorInit) {
    super(init.message);
    this.name = 'ImportApiError';
    this.status = init.status;
    if (init.code !== undefined) this.code = init.code;
    if (init.details !== undefined) this.details = init.details;
    this.offline = init.offline ?? init.status === 0;
  }
}

export interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
}

async function readError(response: Response, fallback: string): Promise<ImportApiError> {
  let body: ErrorEnvelope = {};
  try {
    body = (await response.json()) as ErrorEnvelope;
  } catch {
    // Non-JSON error responses still map to the HTTP status.
  }
  const details = body.error?.details;
  return new ImportApiError({
    status: response.status,
    code: body.error?.code,
    message: body.error?.message ?? fallback,
    details: details && typeof details === 'object' ? details : undefined,
    offline: false
  });
}

function networkError(): ImportApiError {
  return new ImportApiError({
    status: 0,
    code: 'network',
    message: '서버에 연결할 수 없습니다.',
    offline: true
  });
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ImportApiError({
      status: response.status,
      code: 'invalid_response',
      message: fallback,
      offline: false
    });
  }
}

export function createHttpImportApi(fetchImpl: typeof fetch = fetch, baseUrl = ''): ImportApi {
  const base = `${baseUrl}/api/v1/imports`;
  const jobUrl = (id: string) => `${base}/${encodeURIComponent(id)}`;

  return {
    async upload(input) {
      const query = new URLSearchParams({
        filename: input.filename,
        delimiter: input.delimiter,
        has_header: input.hasHeader ? '1' : '0'
      });
      try {
        const response = await fetchImpl(`${base}?${query.toString()}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            accept: 'application/json',
            'content-type': 'application/octet-stream'
          },
          body: input.file
        });
        if (response.status === 201) {
          return await readJson<UploadResult>(response, '업로드 응답을 읽지 못했습니다.');
        }
        throw await readError(response, '파일을 올리지 못했습니다.');
      } catch (error) {
        if (error instanceof ImportApiError) throw error;
        throw networkError();
      }
    },

    async preview(id, options) {
      try {
        const response = await fetchImpl(`${jobUrl(id)}/preview`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(options)
        });
        if (response.status === 200) {
          return await readJson<PreviewResult>(response, '미리보기 응답을 읽지 못했습니다.');
        }
        throw await readError(response, '미리보기를 만들지 못했습니다.');
      } catch (error) {
        if (error instanceof ImportApiError) throw error;
        throw networkError();
      }
    },

    async run(id, options) {
      try {
        const response = await fetchImpl(`${jobUrl(id)}/run`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json'
          },
          body: JSON.stringify(options)
        });
        if (response.status === 200) {
          return await readJson<RunResult>(response, '실행 응답을 읽지 못했습니다.');
        }
        throw await readError(response, '임포트를 실행하지 못했습니다.');
      } catch (error) {
        if (error instanceof ImportApiError) throw error;
        throw networkError();
      }
    },

    errorsCsvUrl(id) {
      return `${jobUrl(id)}/errors.csv`;
    }
  };
}
