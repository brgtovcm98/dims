/** Default same-origin HTTP transport (F 4절). */
import type {
  PullParams,
  PullResponse,
  PushRequest,
  PushResponse,
  SyncTransport,
  TransportResult
} from './protocol.js';

const BASE = '/api/v1';

async function readBody<T>(response: Response): Promise<T | null> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function createHttpTransport(fetchImpl: typeof fetch = fetch, baseUrl = ''): SyncTransport {
  return {
    async push(request: PushRequest): Promise<TransportResult<PushResponse>> {
      const response = await fetchImpl(`${baseUrl}${BASE}/sync/push`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(request)
      });
      return { status: response.status, body: await readBody<PushResponse>(response) };
    },

    async pull(params: PullParams): Promise<TransportResult<PullResponse>> {
      const query = new URLSearchParams({
        since: String(params.since),
        epoch: params.epoch,
        protocol: String(params.protocol)
      });
      if (params.counts) query.set('counts', '1');
      const response = await fetchImpl(`${baseUrl}${BASE}/sync/pull?${query.toString()}`, {
        credentials: 'same-origin'
      });
      return { status: response.status, body: await readBody<PullResponse>(response) };
    },

    async uploadMedia(input) {
      const form = new FormData();
      form.set('sha256', input.sha256);
      form.set('mime', input.mime);
      form.set('file', input.blob, input.sha256);
      const response = await fetchImpl(`${baseUrl}${BASE}/media`, {
        method: 'POST',
        credentials: 'same-origin',
        body: form
      });
      return {
        status: response.status,
        body: await readBody<{ ok: boolean; sha256?: string }>(response)
      };
    },

    async fetchMedia(sha256: string) {
      const response = await fetchImpl(`${baseUrl}/media/${sha256}`, {
        credentials: 'same-origin'
      });
      if (!response.ok) return null;
      return {
        blob: await response.blob(),
        mime: response.headers.get('content-type') ?? 'application/octet-stream'
      };
    }
  };
}
