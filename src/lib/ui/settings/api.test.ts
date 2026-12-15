import { describe, expect, it } from 'vitest';
import { createHttpDevicesApi, devicesApiErrorMessage, type DeviceItem } from './api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const device: DeviceItem = {
  id: 'device-1',
  name: 'Phone',
  userAgent: null,
  lastSyncAt: null,
  lastServerSeq: 0,
  lastAppliedSeq: 0,
  clockOffsetMs: 0,
  revokedAt: null,
  current: true
};

describe('devices API contract (E 1절, F 6절)', () => {
  it('lists devices from GET /api/v1/devices', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const api = createHttpDevicesApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { devices: [device] });
    }) as typeof fetch);

    await expect(api.list()).resolves.toEqual({ ok: true, devices: [device] });
    expect(calls[0]?.url).toBe('/api/v1/devices');
    expect(calls[0]?.init?.method).toBe('GET');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('maps non-200 responses to Korean without exposing server English text', async () => {
    const api = createHttpDevicesApi((async () =>
      jsonResponse(401, {
        error: { code: 'unauthorized', message: 'A session is required' }
      })) as typeof fetch);

    const outcome = await api.list();
    expect(outcome).toEqual({
      ok: false,
      offline: false,
      status: 401,
      message: '다시 로그인해 주세요.'
    });
    if (!outcome.ok) expect(outcome.message).not.toContain('A session is required');
    expect(devicesApiErrorMessage(403, 'fallback')).toBe('권한이 없습니다. 다시 로그인해 주세요.');
    expect(devicesApiErrorMessage(409, 'fallback')).toBe('현재 기기는 폐기할 수 없습니다.');
    expect(devicesApiErrorMessage(500, 'fallback')).toContain('서버 오류');
    expect(devicesApiErrorMessage(undefined, 'fallback')).toBe('fallback');
  });

  it('reports offline network failures without throwing', async () => {
    const api = createHttpDevicesApi((async () => {
      throw new Error('down');
    }) as typeof fetch);

    await expect(api.list()).resolves.toEqual({
      ok: false,
      offline: true,
      message: '인터넷 연결 시 표시'
    });
  });

  it('revokes a device through POST /api/v1/devices/:id/revoke', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const api = createHttpDevicesApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, { id: 'device-2', revoked_at: 123 });
    }) as typeof fetch);

    await expect(api.revoke('device-2')).resolves.toEqual({
      ok: true,
      id: 'device-2',
      revokedAt: 123
    });
    expect(calls[0]?.url).toBe('/api/v1/devices/device-2/revoke');
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('surfaces revoke errors in Korean', async () => {
    const api = createHttpDevicesApi((async () =>
      jsonResponse(404, {
        error: { code: 'not_found', message: 'device not found: x' }
      })) as typeof fetch);
    const outcome = await api.revoke('x');
    expect(outcome).toEqual({
      ok: false,
      offline: false,
      status: 404,
      message: '기기를 찾을 수 없습니다.'
    });
    if (!outcome.ok) expect(outcome.message).not.toContain('device not found');
  });
});
