import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError } from '../service/errors.js';
import { readJsonBody } from './body.js';
import { fail, toErrorResponse } from './errors.js';

describe('server error responses (E 2절)', () => {
  it('marks error responses no-store, including 410 gone', async () => {
    const zodError = (() => {
      try {
        z.string().parse(1);
      } catch (error) {
        return error;
      }
      throw new Error('expected zod failure');
    })();

    const responses = [
      fail('gone', 'Requested cursor is older than purged tombstones'),
      toErrorResponse(new DomainError('gone', 'Requested cursor is older than purged tombstones')),
      toErrorResponse(new DomainError('invalid_input', 'bad', { reason: 'test' }, 422)),
      toErrorResponse(zodError),
      toErrorResponse(new Error('boom'))
    ];

    for (const response of responses) {
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(responses[0]?.status).toBe(410);
    expect(responses[1]?.status).toBe(410);
    expect(responses[2]?.status).toBe(422);
    expect(responses[3]?.status).toBe(400);
    expect(responses[4]?.status).toBe(500);
  });

  it('maps adapter body-size 413 errors to payload_too_large JSON', async () => {
    const adapterError = Object.assign(new Error('request body size exceeded'), { status: 413 });
    const response = toErrorResponse(adapterError);
    expect(response.status).toBe(413);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: { code: 'payload_too_large', message: 'Request body exceeds size limit' }
    });

    const fakeRequest = {
      json: async () => {
        throw adapterError;
      }
    } as unknown as Request;
    const read = await readJsonBody(fakeRequest);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.response.status).toBe(413);
      expect((await read.response.json()).error.code).toBe('payload_too_large');
    }
  });

  it('keeps malformed JSON as invalid_input 400 in readJsonBody', async () => {
    const request = new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{'
    });
    const read = await readJsonBody(request);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.response.status).toBe(400);
      expect(await read.response.json()).toEqual({
        error: { code: 'invalid_input', message: 'Request body must be valid JSON' }
      });
    }
  });
});
