/** Default same-origin HTTP transport (F 4절). */
import type {
  MediaUploadResponse,
  PullPage,
  PullParams,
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

    async pull(params: PullParams): Promise<TransportResult<PullPage>> {
      const query = new URLSearchParams({
        since: String(params.since),
        protocol: String(params.protocol)
      });
      if (params.epoch) query.set('epoch', params.epoch);
      if (params.counts) query.set('counts', '1');
      if (params.full_purge_seq !== undefined) {
        query.set('full_purge_seq', String(params.full_purge_seq));
      }
      const response = await fetchImpl(`${baseUrl}${BASE}/sync/pull?${query.toString()}`, {
        credentials: 'same-origin'
      });
      return { status: response.status, body: await readBody<PullPage>(response) };
    },

    // F 4절 media upload: the sha256 travels as a query parameter and the
    // file as the raw body; the server hashes the bytes itself and sniffs
    // the MIME type, so no form fields are needed.
    async uploadMedia(input) {
      const query = new URLSearchParams({ sha256: input.sha256 });
      const response = await fetchImpl(`${baseUrl}${BASE}/media?${query.toString()}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': input.mime },
        body: input.blob
      });
      return {
        status: response.status,
        body: await readBody<MediaUploadResponse>(response)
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
