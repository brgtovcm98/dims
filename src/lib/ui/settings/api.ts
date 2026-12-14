/**
 * Online-only devices API contract for P07 (E 1·4절, F 6절).
 *
 * Only `GET /api/v1/devices` and `POST /api/v1/devices/:id/revoke` are called
 * from the settings screen; everything else stays a local write.
 */
export interface DeviceItem {
  id: string;
  name: string;
  userAgent: string | null;
  lastSyncAt: number | null;
  lastServerSeq: number;
  lastAppliedSeq: number;
  clockOffsetMs: number;
  revokedAt: number | null;
  current: boolean;
}

export type DevicesOutcome =
  | { ok: true; devices: DeviceItem[] }
  | { ok: false; offline: boolean; status?: number; message: string };

export type RevokeOutcome =
  | { ok: true; id: string; revokedAt: number }
  | { ok: false; offline: boolean; status?: number; message: string };

interface ErrorEnvelope {
  error?: { code?: string; message?: string };
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as ErrorEnvelope;
  return body.error?.message ?? fallback;
}

export interface DevicesApi {
  list(): Promise<DevicesOutcome>;
  revoke(id: string): Promise<RevokeOutcome>;
}

export function createHttpDevicesApi(fetchImpl: typeof fetch = fetch): DevicesApi {
  return {
    async list() {
      try {
        const response = await fetchImpl('/api/v1/devices', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json()) as { devices?: DeviceItem[] };
          return { ok: true, devices: Array.isArray(body.devices) ? body.devices : [] };
        }
        return {
          ok: false,
          offline: false,
          status: response.status,
          message: await errorMessage(response, '기기 목록을 불러오지 못했습니다.')
        };
      } catch {
        return {
          ok: false,
          offline: true,
          message: '인터넷 연결 시 표시'
        };
      }
    },

    async revoke(id: string) {
      try {
        const response = await fetchImpl(`/api/v1/devices/${encodeURIComponent(id)}/revoke`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json' }
        });
        if (response.status === 200) {
          const body = (await response.json()) as { id?: string; revoked_at?: number };
          return {
            ok: true,
            id: body.id ?? id,
            revokedAt: body.revoked_at ?? Date.now()
          };
        }
        return {
          ok: false,
          offline: false,
          status: response.status,
          message: await errorMessage(response, '기기를 폐기하지 못했습니다.')
        };
      } catch {
        return {
          ok: false,
          offline: true,
          message: '인터넷 연결 시 표시'
        };
      }
    }
  };
}
