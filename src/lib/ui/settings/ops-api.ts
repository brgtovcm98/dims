/**
 * Read-only operational status API client for P07 data·backup (E 2절, G 3·5절,
 * H P07). Only `GET /api/v1/ops/status` is called; export is a plain GET
 * download link and no server write endpoint is added here.
 */
export interface OpsUsage {
  db: number;
  media: number;
  backups: number;
}

export interface OpsStatus {
  last_backup_at: number | null;
  last_backup_size_bytes: number | null;
  last_backup_attempt_at: number | null;
  last_backup_error_at: number | null;
  last_purge_at: number | null;
  last_purge_error_at: number | null;
  usage_bytes: OpsUsage;
}

export type OpsStatusOutcome =
  | { ok: true; data: OpsStatus }
  | { ok: false; offline: boolean; status?: number; authRequired: boolean; message: string };

export function opsApiErrorMessage(status: number | undefined): string {
  if (status === 401) return '다시 로그인해 주세요.';
  if (status === 403) return '이 기기에서는 접근할 수 없습니다. 다시 로그인해 주세요.';
  if (status === 404) return '운영 상태를 찾을 수 없습니다.';
  if (status === 400 || status === 422) return '입력값을 확인해 주세요.';
  if (status !== undefined && status >= 500) {
    return '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }
  return '백업 상태를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function parseOpsStatus(body: unknown): OpsStatus {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const usage =
    record.usage_bytes && typeof record.usage_bytes === 'object'
      ? (record.usage_bytes as Record<string, unknown>)
      : {};
  return {
    last_backup_at: numberOrNull(record.last_backup_at),
    last_backup_size_bytes: numberOrNull(record.last_backup_size_bytes),
    last_backup_attempt_at: numberOrNull(record.last_backup_attempt_at),
    last_backup_error_at: numberOrNull(record.last_backup_error_at),
    last_purge_at: numberOrNull(record.last_purge_at),
    last_purge_error_at: numberOrNull(record.last_purge_error_at),
    usage_bytes: {
      db: nonNegative(usage.db),
      media: nonNegative(usage.media),
      backups: nonNegative(usage.backups)
    }
  };
}

export interface OpsApi {
  status(): Promise<OpsStatusOutcome>;
}

export function createHttpOpsApi(fetchImpl: typeof fetch = fetch): OpsApi {
  return {
    async status() {
      try {
        const response = await fetchImpl('/api/v1/ops/status', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json()) as unknown;
          return { ok: true, data: parseOpsStatus(body) };
        }
        const status = response.status;
        return {
          ok: false,
          offline: false,
          status,
          authRequired: status === 401 || status === 403,
          message: opsApiErrorMessage(status)
        };
      } catch {
        return {
          ok: false,
          offline: true,
          authRequired: false,
          message: '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
        };
      }
    }
  };
}
