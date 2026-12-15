import { describe, expect, it } from 'vitest';
import { POST as postUpload } from './+server.js';
import { POST as postPreview } from './[id]/preview/+server.js';
import { POST as postRun } from './[id]/run/+server.js';
import { GET as getErrorsCsv } from './[id]/errors.csv/+server.js';

type ImportEvents = {
  upload: Parameters<typeof postUpload>[0];
  preview: Parameters<typeof postPreview>[0];
  run: Parameters<typeof postRun>[0];
  errorsCsv: Parameters<typeof getErrorsCsv>[0];
};

const VALID_OPTIONS = {
  delimiter: 'auto',
  has_header: true,
  notetype_id: 'basic',
  version_id: 'basic@1',
  deck_id: 'deck-1',
  tags: [],
  mapping: [
    { kind: 'field', field_id: 'front' },
    { kind: 'field', field_id: 'back' }
  ],
  duplicate: 'skip'
};

function makeEvents(
  locals: App.Locals,
  input: {
    uploadUrl?: string;
    uploadBody?: BodyInit | null;
    uploadHeaders?: Record<string, string>;
    previewBody?: BodyInit | null;
    runBody?: BodyInit | null;
  } = {}
): ImportEvents {
  const uploadUrl = input.uploadUrl ?? 'http://localhost/api/v1/imports?filename=a.csv';
  const jsonHeaders = { 'content-type': 'application/json' };
  return {
    upload: {
      locals,
      url: new URL(uploadUrl),
      request: new Request(uploadUrl, {
        method: 'POST',
        headers: input.uploadHeaders,
        body: input.uploadBody ?? 'front,back\na,b\n'
      })
    } as unknown as ImportEvents['upload'],
    preview: {
      locals,
      params: { id: 'job-1' },
      url: new URL('http://localhost/api/v1/imports/job-1/preview'),
      request: new Request('http://localhost/api/v1/imports/job-1/preview', {
        method: 'POST',
        headers: jsonHeaders,
        body: input.previewBody ?? JSON.stringify(VALID_OPTIONS)
      })
    } as unknown as ImportEvents['preview'],
    run: {
      locals,
      params: { id: 'job-1' },
      url: new URL('http://localhost/api/v1/imports/job-1/run'),
      request: new Request('http://localhost/api/v1/imports/job-1/run', {
        method: 'POST',
        headers: jsonHeaders,
        body: input.runBody ?? JSON.stringify(VALID_OPTIONS)
      })
    } as unknown as ImportEvents['run'],
    errorsCsv: {
      locals,
      params: { id: 'job-1' },
      url: new URL('http://localhost/api/v1/imports/job-1/errors.csv')
    } as unknown as ImportEvents['errorsCsv']
  };
}

describe('import API session guard (E 2절, E 4절)', () => {
  it('answers 401 without a session on all four routes', async () => {
    const events = makeEvents({});
    const responses = [
      await postUpload(events.upload),
      await postPreview(events.preview),
      await postRun(events.run),
      await getErrorsCsv(events.errorsCsv)
    ];
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(await response.json()).toEqual({
        error: { code: 'unauthorized', message: 'A session is required' }
      });
    }
  });

  it('does not accept a Bearer token instead of the session cookie', async () => {
    const events = makeEvents({}, { uploadHeaders: { authorization: 'Bearer some-token' } });
    const response = await postUpload(events.upload);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: 'unauthorized', message: 'A session is required' }
    });
  });

  it('answers 403 for a revoked device on all four routes', async () => {
    const events = makeEvents({
      sessionId: 'session-1',
      deviceId: 'device-a',
      deviceRevoked: true
    });
    const responses = [
      await postUpload(events.upload),
      await postPreview(events.preview),
      await postRun(events.run),
      await getErrorsCsv(events.errorsCsv)
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: { code: 'forbidden', message: 'This device was revoked' }
      });
    }
  });
});

describe('import API input validation (E 2절)', () => {
  const locals: App.Locals = { sessionId: 'session-1', deviceId: 'device-a' };

  it('validates upload query with zod before touching the DB', async () => {
    const events = makeEvents(locals, { uploadUrl: 'http://localhost/api/v1/imports' });
    const response = await postUpload(events.upload);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('invalid_input');
    expect(body.error.message).toBe('Request validation failed');
    expect(body.error.details).toHaveProperty('filename');
  });

  it('rejects overlong or control-character filenames with 422 before touching the DB', async () => {
    const longName = 'a'.repeat(256);
    const longEvents = makeEvents(locals, {
      uploadUrl: `http://localhost/api/v1/imports?filename=${longName}`
    });
    const longResponse = await postUpload(longEvents.upload);
    expect(longResponse.status).toBe(422);
    expect(await longResponse.json()).toMatchObject({
      error: {
        code: 'invalid_input',
        details: { reason: 'invalid_filename', detail: 'too_long' }
      }
    });

    const controlEvents = makeEvents(locals, {
      uploadUrl: 'http://localhost/api/v1/imports?filename=bad%00name.csv'
    });
    const controlResponse = await postUpload(controlEvents.upload);
    expect(controlResponse.status).toBe(422);
    expect(await controlResponse.json()).toMatchObject({
      error: {
        code: 'invalid_input',
        details: { reason: 'invalid_filename', detail: 'control_characters' }
      }
    });
  });

  it('rejects malformed JSON and invalid ImportOptions on preview/run', async () => {
    const badJson = makeEvents(locals, { previewBody: '{', runBody: '{' });
    const previewResponse = await postPreview(badJson.preview);
    expect(previewResponse.status).toBe(400);
    expect(await previewResponse.json()).toEqual({
      error: { code: 'invalid_input', message: 'Request body must be valid JSON' }
    });
    const runResponse = await postRun(badJson.run);
    expect(runResponse.status).toBe(400);
    expect(await runResponse.json()).toEqual({
      error: { code: 'invalid_input', message: 'Request body must be valid JSON' }
    });

    const badOptions = makeEvents(locals, {
      previewBody: JSON.stringify({ ...VALID_OPTIONS, duplicate: 'maybe' }),
      runBody: JSON.stringify({ ...VALID_OPTIONS, mapping: 'not-an-array' })
    });
    const previewInvalid = await postPreview(badOptions.preview);
    expect(previewInvalid.status).toBe(400);
    expect((await previewInvalid.json()).error.code).toBe('invalid_input');
    const runInvalid = await postRun(badOptions.run);
    expect(runInvalid.status).toBe(400);
    expect((await runInvalid.json()).error.code).toBe('invalid_input');
  });
});
