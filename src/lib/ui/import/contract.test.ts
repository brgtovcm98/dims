import { describe, expect, it } from 'vitest';
import {
  createHttpImportApi,
  ImportApiError,
  type ImportOptions,
  type PreviewResult,
  type RunResult,
  type UploadResult
} from './contract.js';
import { importErrorMessage } from './model.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

const uploadBody: UploadResult = {
  id: 'job-1',
  filename: 'words.csv',
  delimiter: 'comma',
  has_header: true,
  row_count: 2,
  columns: [
    { index: 0, header: 'front' },
    { index: 1, header: 'back' }
  ],
  sample_rows: [['apple', '사과']],
  notetype_id: 'basic',
  version_id: 'basic@1',
  suggested_mapping: [
    { kind: 'field', field_id: 'front' },
    { kind: 'field', field_id: 'back' }
  ]
};

const options: ImportOptions = {
  delimiter: 'comma',
  has_header: true,
  notetype_id: 'basic',
  version_id: 'basic@1',
  deck_id: 'deck-1',
  tags: ['food'],
  mapping: [
    { kind: 'field', field_id: 'front' },
    { kind: 'field', field_id: 'back' }
  ],
  duplicate: 'skip'
};

const previewBody: PreviewResult = {
  id: 'job-1',
  delimiter: 'comma',
  has_header: true,
  row_count: 2,
  columns: [
    { index: 0, header: 'front' },
    { index: 1, header: 'back' }
  ],
  sample_rows: [['apple', '사과']],
  version_id: 'basic@1',
  rows: [
    {
      row_number: 2,
      fields: { front: 'apple', back: '' },
      tags: [],
      action: 'error',
      cards: 0,
      warnings: [],
      errors: [{ field_id: 'back', reason: 'required' }]
    }
  ],
  totals: { notes_to_add: 0, cards_to_create: 0, skipped: 0, errors: 2, warnings: 0 }
};

const runBody: RunResult = {
  id: 'job-1',
  status: 'done',
  summary: { notes_added: 1, cards_created: 1, skipped: 1, errors: 0 },
  error_count: 0
};

describe('import API contract client (E 2절 임포트 API)', () => {
  it('uploads raw bytes with filename/delimiter/has_header query parameters', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const api = createHttpImportApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(201, uploadBody);
    }) as typeof fetch);

    const file = new Blob(['front,back\napple,사과'], { type: 'text/csv' });
    const result = await api.upload({
      file,
      filename: 'words.csv',
      delimiter: 'auto',
      hasHeader: true
    });

    expect(result).toEqual(uploadBody);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url, 'http://localhost');
    expect(url.pathname).toBe('/api/v1/imports');
    expect(url.searchParams.get('filename')).toBe('words.csv');
    expect(url.searchParams.get('delimiter')).toBe('auto');
    expect(url.searchParams.get('has_header')).toBe('1');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.credentials).toBe('same-origin');
    expect(calls[0]!.init?.body).toBe(file);
  });

  it('posts JSON options to preview/run and builds the errors CSV URL', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const api = createHttpImportApi((async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse(200, String(url).endsWith('/preview') ? previewBody : runBody);
    }) as typeof fetch);

    await expect(api.preview('job-1', options)).resolves.toEqual(previewBody);
    await expect(api.run('job-1', options)).resolves.toEqual(runBody);

    expect(calls[0]!.url).toBe('/api/v1/imports/job-1/preview');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(options);
    expect(calls[1]!.url).toBe('/api/v1/imports/job-1/run');
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual(options);
    expect(api.errorsCsvUrl('job 1')).toBe('/api/v1/imports/job%201/errors.csv');
  });

  it('maps 413, 422 encoding, 409 and network failures to Korean messages', async () => {
    const uploadTooLarge = createHttpImportApi((async () =>
      jsonResponse(413, {
        error: { code: 'payload_too_large', message: 'too large' }
      })) as typeof fetch);
    await expect(
      uploadTooLarge.upload({
        file: new Blob(['x']),
        filename: 'big.csv',
        delimiter: 'auto',
        hasHeader: true
      })
    ).rejects.toMatchObject({ status: 413, code: 'payload_too_large' });

    try {
      await uploadTooLarge.upload({
        file: new Blob(['x']),
        filename: 'big.csv',
        delimiter: 'auto',
        hasHeader: true
      });
    } catch (error) {
      expect(importErrorMessage(error)).toContain('최대 10MB·5만 행');
    }

    const uploadEncoding = createHttpImportApi((async () =>
      jsonResponse(422, {
        error: {
          code: 'invalid_input',
          message: 'not utf-8',
          details: { reason: 'encoding' }
        }
      })) as typeof fetch);
    let encodingError: unknown;
    try {
      await uploadEncoding.upload({
        file: new Blob(['x']),
        filename: 'sjis.csv',
        delimiter: 'auto',
        hasHeader: true
      });
    } catch (error) {
      encodingError = error;
    }
    expect(encodingError).toBeInstanceOf(ImportApiError);
    expect(importErrorMessage(encodingError)).toContain('UTF-8');

    const conflict = createHttpImportApi((async () =>
      jsonResponse(409, {
        error: {
          code: 'conflict',
          message: 'version changed',
          details: { current_version_id: 'basic@2' }
        }
      })) as typeof fetch);
    let conflictError: unknown;
    try {
      await conflict.run('job-1', options);
    } catch (error) {
      conflictError = error;
    }
    expect(importErrorMessage(conflictError)).toContain('다시 매핑하고 미리보기');

    const offline = createHttpImportApi((async () => {
      throw new Error('down');
    }) as typeof fetch);
    let offlineError: unknown;
    try {
      await offline.preview('job-1', options);
    } catch (error) {
      offlineError = error;
    }
    expect(offlineError).toMatchObject({ status: 0, offline: true });
    expect(importErrorMessage(offlineError)).toContain('인터넷 연결');
  });
});
