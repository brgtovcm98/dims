import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle, handleError } from '../../../hooks.server.js';
import { logServerError, requestLogLine, stackFramesOnly } from './log.js';

type HandleEvent = Parameters<typeof handle>[0]['event'];
type HandleErrorInput = Parameters<typeof handleError>[0];

function eventFor(path: string, method = 'GET'): HandleEvent {
  return {
    url: new URL(`http://localhost${path}`),
    request: new Request(`http://localhost${path}`, { method }),
    cookies: { get: () => undefined },
    locals: {}
  } as unknown as HandleEvent;
}

describe('structured server logs (G 5절, I 9절)', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs { t, level, method, path, status, duration_ms } without query, headers, body or secrets', async () => {
    const secretQuery = 'token=SECRET_TOKEN&filename=SECRET_FILE.csv';
    const response = await handle({
      event: eventFor(`/api/v1/sync/push?${secretQuery}`, 'POST'),
      resolve: async () => new Response('SECRET_RESPONSE_BODY', { status: 400 })
    });
    expect(response.status).toBe(400);
    expect(logSpy).toHaveBeenCalledTimes(1);
    const raw = String(logSpy.mock.calls[0]![0]);
    const line = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(line)).toEqual(['t', 'level', 'method', 'path', 'status', 'duration_ms']);
    expect(line).toMatchObject({
      level: 'info',
      method: 'POST',
      path: '/api/v1/sync/push',
      status: 400
    });
    expect(typeof line.t).toBe('number');
    expect(typeof line.duration_ms).toBe('number');
    expect((line.duration_ms as number) >= 0).toBe(true);
    expect(raw).not.toContain('SECRET');
    expect(raw).not.toContain('filename');
  });

  it('uses level error for 5xx responses and skips /healthz', async () => {
    await handle({
      event: eventFor('/api/v1/ops/status'),
      resolve: async () => new Response('{}', { status: 503 })
    });
    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(line.level).toBe('error');
    expect(line.status).toBe(503);

    await handle({
      event: eventFor('/healthz'),
      resolve: async () => Response.json({ ok: true })
    });
    expect(logSpy).toHaveBeenCalledTimes(1);
  });

  it('logs 500 when resolve throws and still rethrows', async () => {
    await expect(
      handle({
        event: eventFor('/api/v1/sync/pull'),
        resolve: async () => {
          throw new Error('SECRET_MESSAGE');
        }
      })
    ).rejects.toThrow('SECRET_MESSAGE');
    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(logSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(line).toMatchObject({ path: '/api/v1/sync/pull', status: 500, level: 'error' });
    expect(JSON.stringify(line)).not.toContain('SECRET');
  });

  it('handleError logs only error name and stack frames without the message', async () => {
    const error = new Error('SECRET_CARD_CONTENT token=SECRET_TOKEN');
    error.name = 'SecretErrorName';
    error.stack =
      'SecretErrorName: SECRET_CARD_CONTENT token=SECRET_TOKEN\n    at secretHandler (/srv/app.ts:10:2)\n    at run (/srv/run.ts:20:3)';
    await handleError({
      kind: 'unknown',
      error,
      event: eventFor('/notes')
    } as HandleErrorInput);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const raw = String(errorSpy.mock.calls[0]![0]);
    const line = JSON.parse(raw) as Record<string, unknown>;
    expect(line).toMatchObject({ level: 'error', name: 'SecretErrorName' });
    expect(Object.keys(line)).toEqual(['t', 'level', 'name', 'stack']);
    expect(line.stack).toBe(
      '    at secretHandler (/srv/app.ts:10:2)\n    at run (/srv/run.ts:20:3)'
    );
    expect(raw).not.toContain('SECRET_CARD_CONTENT');
    expect(raw).not.toContain('SECRET_TOKEN');
    expect('message' in line).toBe(false);
  });

  it('does not log expected framework/app errors and keeps helpers pure', async () => {
    await handleError({
      kind: 'framework',
      error: { status: 404, message: 'Not Found: /missing?SECRET=1' },
      event: eventFor('/missing')
    } as HandleErrorInput);
    await handleError({
      kind: 'app',
      error: { status: 400, message: 'SECRET_APP_MESSAGE' },
      event: eventFor('/')
    } as HandleErrorInput);
    expect(errorSpy).not.toHaveBeenCalled();

    expect(requestLogLine({ t: 1, method: 'GET', path: '/', status: 200, duration_ms: 3 })).toEqual(
      {
        t: 1,
        level: 'info',
        method: 'GET',
        path: '/',
        status: 200,
        duration_ms: 3
      }
    );
    const messageOnly = new Error('SECRET_MESSAGE');
    messageOnly.stack = 'Error: SECRET_MESSAGE';
    expect(stackFramesOnly(messageOnly)).toBeUndefined();
    const synthetic = new Error('SECRET_MESSAGE');
    synthetic.stack = 'Error: SECRET_MESSAGE\n    at a (/x.ts:1:1)';
    expect(stackFramesOnly(synthetic)).toBe('    at a (/x.ts:1:1)');

    logServerError({ t: 5, error: synthetic });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(errorSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(line).toEqual({
      t: 5,
      level: 'error',
      name: 'Error',
      stack: '    at a (/x.ts:1:1)'
    });
  });
});
