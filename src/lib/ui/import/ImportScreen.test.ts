// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByLabelText, getByRole } from '@testing-library/dom';
import { seedBuiltinData } from '#lib/client/__fixtures__/testing.js';
import { IMPORT_MAX_COLUMNS } from '#lib/shared/limits.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import {
  createHttpImportApi,
  type PreviewResult,
  type RunResult,
  type UploadResult
} from './contract.js';
import ImportScreen from './ImportScreen.svelte';

const NOW = 1_700_000_000_000;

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

const previewBody: PreviewResult = {
  id: 'job-1',
  delimiter: 'comma',
  has_header: true,
  row_count: 2,
  columns: [
    { index: 0, header: 'front' },
    { index: 1, header: 'back' }
  ],
  sample_rows: [['**apple**', '사과']],
  version_id: 'basic@1',
  rows: [
    {
      row_number: 2,
      fields: { front: '**apple**', back: '사과' },
      tags: ['fruit'],
      action: 'add',
      cards: 1,
      warnings: [],
      errors: []
    },
    {
      row_number: 3,
      fields: { front: 'banana', back: '' },
      tags: [],
      action: 'error',
      cards: 0,
      warnings: [],
      errors: [{ field_id: 'back', reason: 'required' }]
    }
  ],
  totals: { notes_to_add: 1, cards_to_create: 1, skipped: 0, errors: 1, warnings: 0 }
};

const runBody: RunResult = {
  id: 'job-1',
  status: 'done',
  summary: { notes_added: 1, cards_created: 1, skipped: 0, errors: 1 },
  error_count: 1
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

interface FetchCall {
  url: string;
  method: string;
  body: BodyInit | null | undefined;
}

type Handler = (call: FetchCall) => Response | Promise<Response>;

function apiWith(handler: Handler) {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = {
      url: String(url),
      method: init?.method ?? 'GET',
      body: init?.body
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { api: createHttpImportApi(fetchImpl), calls };
}

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

interface ScreenOptions {
  openNotes?: () => Promise<void>;
  requestSync?: () => Promise<{ state: string }>;
  navigateToNotes?: () => Promise<void>;
  notify?: (message: string) => void;
}

function mountScreen(api: ReturnType<typeof apiWith>['api'], options: ScreenOptions = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(mount(ImportScreen, { target, props: { api, ...options } }));
  return target;
}

function pickFile(target: HTMLElement, file: File): void {
  const input = target.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('file input missing');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  fireEvent.change(input);
}

function clickButton(target: HTMLElement, label: string): void {
  const button = [...target.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label
  );
  if (!button) throw new Error(`button missing: ${label}`);
  fireEvent.click(button);
}

async function clickRunWhenReady(target: HTMLElement): Promise<void> {
  await waitFor(() => {
    const button = [...target.querySelectorAll('button')].find(
      (item) => item.textContent?.trim() === '임포트 실행'
    ) as HTMLButtonElement | undefined;
    return button !== undefined && !button.disabled;
  });
  clickButton(target, '임포트 실행');
}

async function seedOnlyUnsyncedType(): Promise<void> {
  const runtime = getRuntime();
  await runtime.db.note_type.clear();
  await runtime.db.note_type_version.clear();
  await runtime.db.note_type.put({
    id: 'local-type',
    name: '로컬 유형',
    current_version_id: 'local@1',
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 0
  });
  await runtime.db.note_type_version.put({
    id: 'local@1',
    type_id: 'local-type',
    parent_id: null,
    definition: {
      fields: [
        { id: 'f1', name: '앞면', kind: 'markdown', required: true },
        { id: 'f2', name: '뒷면', kind: 'markdown', required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: '기본',
          mode: 'blocks',
          front: [{ field_id: 'f1', style: 'body' }],
          back: [{ field_id: 'f2', style: 'body' }]
        }
      ],
      css: ''
    },
    created_at: NOW,
    device_id: null,
    server_seq: 0
  });
}

beforeEach(async () => {
  const runtime = getRuntime();
  await Promise.all([
    runtime.db.settings.clear(),
    runtime.db.sync_state.clear(),
    runtime.db.deck.clear(),
    runtime.db.note_type.clear(),
    runtime.db.note_type_version.clear(),
    runtime.db.outbox.clear(),
    runtime.db.note.clear(),
    runtime.db.card.clear(),
    runtime.db.note_tag.clear()
  ]);
  await seedBuiltinData(runtime.db, NOW);
  app.online = true;
  app.toasts = [];
});

afterEach(async () => {
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('P06 import screen', () => {
  it('runs the 4-step flow with fake fetch, escaped preview table and error CSV link', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url === '/api/v1/imports/job-1/preview') return jsonResponse(200, previewBody);
      if (call.url === '/api/v1/imports/job-1/run') return jsonResponse(200, runBody);
      return jsonResponse(404, { error: { code: 'not_found', message: 'missing' } });
    });
    const navigated: string[] = [];
    const target = mountScreen(api, {
      openNotes: async () => {
        navigated.push('notes');
      }
    });

    pickFile(target, new File(['front,back\napple,사과'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));

    const uploadUrl = new URL(calls[0]!.url, 'http://localhost');
    expect(uploadUrl.searchParams.get('filename')).toBe('words.csv');
    expect(uploadUrl.searchParams.get('delimiter')).toBe('auto');
    expect(uploadUrl.searchParams.get('has_header')).toBe('1');
    expect(target.textContent).toContain('words.csv');
    expect(target.textContent).toContain('2행 · UTF-8');
    expect(target.textContent?.match(/자동 매핑/g)?.length).toBeGreaterThanOrEqual(2);
    expect((getByLabelText(target, '노트 유형') as HTMLSelectElement).value).toBe('basic');
    expect(target.textContent).toContain('현재 버전 v1');
    expect(target.querySelector('select[aria-label="대상 버전"]')).toBeNull();
    expect((getByLabelText(target, '덱') as HTMLSelectElement).value).toBe('deck-1');
    expect((getByLabelText(target, '중복 처리') as HTMLSelectElement).value).toBe('skip');

    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await waitFor(() => target.querySelectorAll('tr.preview-row').length === 2);

    const previewCall = calls.find((call) => call.url.endsWith('/preview'));
    expect(previewCall).toBeDefined();
    expect(JSON.parse(String(previewCall!.body))).toMatchObject({
      delimiter: 'comma',
      has_header: true,
      notetype_id: 'basic',
      version_id: 'basic@1',
      deck_id: 'deck-1',
      duplicate: 'skip',
      tags: []
    });
    expect(target.textContent).toContain('전체 행');
    expect(target.textContent).toContain('추가 예정');
    expect(target.textContent).toContain('중복 건너뜀');
    expect(target.textContent).toContain('카드 1장');
    expect(target.textContent).toContain('중복 및 오류 행을 제외하고 노트 1개를 추가합니다.');

    const previewRows = [...target.querySelectorAll<HTMLTableRowElement>('tr.preview-row')];
    expect(target.querySelectorAll('.card-host')).toHaveLength(0);
    expect(previewRows[0]?.textContent).toContain('**apple**');
    expect(previewRows[0]?.textContent).toContain('사과');
    expect(previewRows[0]?.textContent).toContain('fruit');
    expect(previewRows[0]?.textContent).toContain('추가');
    expect(previewRows[1]?.classList.contains('error-row')).toBe(true);
    expect(previewRows[1]?.textContent).toContain('오류 · 뒷면 누락');
    expect(previewRows[1]?.textContent).toContain('비어 있음');

    await clickRunWhenReady(target);
    const runButton = [...target.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '임포트 실행'
    );
    if (runButton) fireEvent.click(runButton);
    await waitFor(() => (target.textContent ?? '').includes('노트 1개를 추가했습니다'));

    expect(calls.filter((call) => call.url.endsWith('/run'))).toHaveLength(1);
    expect(target.textContent).toContain('추가 완료');
    expect(target.textContent).toContain('카드 1장');
    const errorCard = target.querySelector<HTMLElement>('.error-result-card');
    expect(errorCard).not.toBeNull();
    expect(errorCard?.textContent).toContain('오류 1행');
    expect(errorCard?.textContent).toContain('파일 3행');
    expect(errorCard?.textContent).toContain('뒷면에 값이 없습니다.');
    const download = target.querySelector<HTMLAnchorElement>('a.download-link');
    expect(download?.textContent?.trim()).toBe('오류 행 CSV 다운로드');
    expect(download?.getAttribute('href')).toBe('/api/v1/imports/job-1/errors.csv');
    expect(download?.getAttribute('download')).toBe('import-errors-job-1.csv');
    const resultButtons = [...target.querySelectorAll('button')].map((button) =>
      button.textContent?.trim()
    );
    expect(resultButtons).not.toContain('설정으로 돌아가기');
    expect(resultButtons).not.toContain('미리보기');
    expect(resultButtons).toContain('다른 파일 가져오기');
    expect(resultButtons).toContain('노트 목록으로');

    clickButton(target, '노트 목록으로');
    await waitFor(() => navigated.includes('notes'));
  });

  it('shows the 4-step progress stepper with completed checks and current step', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, previewBody);
      if (call.url.endsWith('/run')) return jsonResponse(200, runBody);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    const stepItems = () => [...target.querySelectorAll<HTMLLIElement>('ol.steps li')];
    expect(stepItems().map((item) => item.textContent?.trim())).toEqual([
      '1 파일 선택',
      '2 설정',
      '3 미리보기',
      '4 결과'
    ]);
    expect(stepItems()[0]?.getAttribute('aria-current')).toBe('step');
    expect(stepItems()[0]?.querySelector('.step-marker')?.textContent?.trim()).toBe('1');
    expect(stepItems()[0]?.querySelector('.step-marker svg')).toBeNull();

    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    expect(stepItems()[0]?.classList.contains('done')).toBe(true);
    expect(stepItems()[0]?.querySelector('.step-marker svg')).not.toBeNull();
    expect(stepItems()[0]?.getAttribute('aria-current')).toBeNull();
    expect(stepItems()[1]?.getAttribute('aria-current')).toBe('step');
    expect(stepItems()[1]?.querySelector('.step-marker')?.textContent?.trim()).toBe('2');

    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    expect(stepItems()[0]?.classList.contains('done')).toBe(true);
    expect(stepItems()[1]?.classList.contains('done')).toBe(true);
    expect(stepItems()[2]?.getAttribute('aria-current')).toBe('step');

    await clickRunWhenReady(target);
    await waitFor(() => (target.textContent ?? '').includes('노트 1개를 추가했습니다'));
    expect(stepItems()[0]?.classList.contains('done')).toBe(true);
    expect(stepItems()[1]?.classList.contains('done')).toBe(true);
    expect(stepItems()[2]?.classList.contains('done')).toBe(true);
    expect(stepItems()[3]?.getAttribute('aria-current')).toBe('step');
  });

  it('highlights error rows in the preview table and renders values as escaped text', async () => {
    const escaped = '<img src=x onerror="alert(1)">';
    const escapedPreview: PreviewResult = {
      ...previewBody,
      rows: [
        {
          ...previewBody.rows[0]!,
          fields: { front: escaped, back: '사과' }
        },
        previewBody.rows[1]!
      ]
    };
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, escapedPreview);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await waitFor(() => target.querySelectorAll('tr.preview-row').length === 2);

    const table = target.querySelector<HTMLTableElement>('.preview-table');
    expect(table).not.toBeNull();
    expect(table?.querySelector('img')).toBeNull();
    expect(table?.textContent).toContain(escaped);
    const errorRows = [...target.querySelectorAll<HTMLTableRowElement>('tr.preview-row.error-row')];
    expect(errorRows).toHaveLength(1);
    expect(errorRows[0]?.textContent).toContain('3');
    expect(errorRows[0]?.textContent).toContain('오류 · 뒷면 누락');
    expect(errorRows[0]?.querySelector('.empty-value')?.textContent).toBe('비어 있음');
    expect(errorRows[0]?.querySelector('.status-with-dot.error .status-dot')).not.toBeNull();
  });

  it('omits the result error card and CSV link when there are no errors', async () => {
    const cleanPreview: PreviewResult = {
      ...previewBody,
      rows: [previewBody.rows[0]!],
      totals: { notes_to_add: 1, cards_to_create: 1, skipped: 0, errors: 0, warnings: 0 }
    };
    const cleanRun: RunResult = {
      ...runBody,
      summary: { notes_added: 1, cards_created: 1, skipped: 0, errors: 0 },
      error_count: 0
    };
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, cleanPreview);
      if (call.url.endsWith('/run')) return jsonResponse(200, cleanRun);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await clickRunWhenReady(target);
    await waitFor(() => (target.textContent ?? '').includes('노트 1개를 추가했습니다'));

    expect(target.querySelector('.error-result-card')).toBeNull();
    expect(target.querySelector('a.download-link')).toBeNull();
    expect(target.textContent).not.toContain('오류 행 CSV 다운로드');
    expect(target.textContent).toContain('추가 완료');
    expect(target.textContent).toContain('카드 1장');
  });

  it('returns to the file step from the result with 다른 파일 가져오기', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, previewBody);
      if (call.url.endsWith('/run')) return jsonResponse(200, runBody);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await clickRunWhenReady(target);
    await waitFor(() => (target.textContent ?? '').includes('노트 1개를 추가했습니다'));

    clickButton(target, '다른 파일 가져오기');
    await waitFor(() => (target.textContent ?? '').includes('파일 형식 예시'));
    expect(target.textContent).not.toContain('노트 1개를 추가했습니다');
    expect(target.querySelector('ol.steps li')?.getAttribute('aria-current')).toBe('step');
    expect(target.querySelector<HTMLInputElement>('input[type="file"]')?.disabled).toBe(false);
    expect(target.querySelector('.file-chip')).toBeNull();

    pickFile(target, new File(['front,back\nc,d'], 'again.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    expect(calls.filter((call) => call.url.startsWith('/api/v1/imports?'))).toHaveLength(2);
  });

  it('refreshes columns and samples through preview (same job) when delimiter/header changes', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) {
        const body = JSON.parse(String(call.body)) as { delimiter: string; has_header: boolean };
        if (!body.has_header) {
          return jsonResponse(200, {
            ...previewBody,
            has_header: false,
            columns: [
              { index: 0, header: null },
              { index: 1, header: null }
            ],
            sample_rows: [['front', 'back']]
          });
        }
        if (body.delimiter === 'tab') {
          return jsonResponse(200, {
            ...previewBody,
            delimiter: 'tab',
            columns: [
              { index: 0, header: 'front' },
              { index: 1, header: 'back' },
              { index: 2, header: 'tag' }
            ],
            sample_rows: [['A', 'B', 'x y']],
            rows: [{ ...previewBody.rows[0]!, row_number: 2 }],
            totals: { notes_to_add: 1, cards_to_create: 1, skipped: 0, errors: 0, warnings: 0 }
          });
        }
        return jsonResponse(200, previewBody);
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(
      target,
      new File(['front\tback\ttag\nA\tB\tx y'], 'words.tsv', { type: 'text/tab-separated-values' })
    );
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));

    const delimiter = getByLabelText(target, '구분자') as HTMLSelectElement;
    fireEvent.change(delimiter, { target: { value: 'tab' } });
    await waitFor(() => (target.textContent ?? '').includes('x y'));
    expect((target.textContent ?? '').includes('열과 샘플을 다시 불러왔습니다')).toBe(true);

    expect(calls.filter((call) => call.url.startsWith('/api/v1/imports?'))).toHaveLength(1);
    const previewCalls = calls.filter((call) => call.url.endsWith('/preview'));
    expect(previewCalls).toHaveLength(1);
    expect(previewCalls[0]!.url).toBe('/api/v1/imports/job-1/preview');
    expect(JSON.parse(String(previewCalls[0]!.body))).toMatchObject({
      delimiter: 'tab',
      has_header: true
    });
    expect((getByLabelText(target, '열 3 매핑') as HTMLSelectElement).value).toBe('tags');
    expect(target.querySelectorAll('.mapping-row')).toHaveLength(3);

    const headerCheckbox = getByLabelText(target, '첫 행을 헤더로 사용') as HTMLInputElement;
    fireEvent.click(headerCheckbox);
    await waitFor(() => (target.textContent ?? '').includes('(헤더 없음)'));
    expect(calls.filter((call) => call.url.startsWith('/api/v1/imports?'))).toHaveLength(1);
    expect(calls.filter((call) => call.url.endsWith('/preview'))).toHaveLength(2);
    expect(JSON.parse(String(calls.at(-1)!.body))).toMatchObject({
      delimiter: 'tab',
      has_header: false
    });
  });

  it('rebuilds mapping after a column-count change returns 422 from preview', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) {
        const body = JSON.parse(String(call.body)) as { delimiter: string; mapping: unknown[] };
        if (body.delimiter === 'tab' && body.mapping.length !== 3) {
          return jsonResponse(422, {
            error: {
              code: 'invalid_input',
              message: 'Invalid column mapping',
              details: {
                reason: 'invalid_mapping',
                errors: [{ code: 'mapping_length', message: 'mapping must have 3 entries' }]
              }
            }
          });
        }
        return jsonResponse(200, {
          ...previewBody,
          delimiter: 'tab',
          columns: [
            { index: 0, header: 'front' },
            { index: 1, header: 'back' },
            { index: 2, header: 'tag' }
          ],
          sample_rows: [['A', 'B', 'x y']]
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(
      target,
      new File(['front\tback\ttag\nA\tB\tx y'], 'words.tsv', { type: 'text/tab-separated-values' })
    );
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    fireEvent.change(getByLabelText(target, '구분자'), { target: { value: 'tab' } });
    await waitFor(() => target.querySelectorAll('.mapping-row').length === 3);

    expect(calls.filter((call) => call.url.startsWith('/api/v1/imports?'))).toHaveLength(1);
    const previewCalls = calls.filter((call) => call.url.endsWith('/preview'));
    expect(previewCalls).toHaveLength(2);
    expect(JSON.parse(String(previewCalls[1]!.body))).toMatchObject({
      delimiter: 'tab',
      mapping: [
        { kind: 'field', field_id: 'front' },
        { kind: 'field', field_id: 'back' },
        { kind: 'tags' }
      ]
    });
    expect((getByLabelText(target, '열 3 매핑') as HTMLSelectElement).value).toBe('tags');
  });

  it('renders the custom-type preview as a 6-column table with a details toggle for remaining fields and tags', async () => {
    const runtime = getRuntime();
    const fieldNames = [
      '단어',
      '읽는 법',
      '뜻',
      '예문',
      '예문 해석',
      '품사',
      '이미지',
      '발음',
      '메모'
    ];
    const fields = fieldNames.map((name, index) => ({
      id: `f${index + 1}`,
      name,
      kind: 'markdown' as const,
      required: index < 3
    }));
    const definition = {
      fields,
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: '단어 → 뜻',
          mode: 'blocks' as const,
          front: [{ field_id: 'f1', style: 'body' as const }],
          back: [{ field_id: 'f3', style: 'body' as const }]
        }
      ],
      css: ''
    };
    await runtime.db.note_type.put({
      id: 'custom-preview-type',
      name: '일본어 단어',
      current_version_id: 'custom-preview@1',
      archived_at: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 5
    });
    await runtime.db.note_type_version.put({
      id: 'custom-preview@1',
      type_id: 'custom-preview-type',
      parent_id: null,
      definition,
      created_at: NOW,
      device_id: 'device-a',
      server_seq: 5
    });
    const columns = fieldNames.map((header, index) => ({ index, header }));
    const upload: UploadResult = {
      id: 'job-custom',
      filename: 'jlpt.csv',
      delimiter: 'comma',
      has_header: true,
      row_count: 2,
      columns,
      sample_rows: [['見直す', 'みなおす', '다시 검토하다']],
      notetype_id: 'basic',
      version_id: 'basic@1',
      suggested_mapping: columns.map(() => ({ kind: 'ignore' as const }))
    };
    const preview: PreviewResult = {
      id: 'job-custom',
      delimiter: 'comma',
      has_header: true,
      row_count: 2,
      columns,
      sample_rows: upload.sample_rows,
      version_id: 'custom-preview@1',
      rows: [
        {
          row_number: 2,
          fields: {
            f1: '見直す',
            f2: 'みなおす',
            f3: '다시 검토하다',
            f4: 'もう一度、計画を見直す。',
            f5: '계획을 다시 한번 검토한다.',
            f6: '동사',
            f7: '',
            f8: '',
            f9: ''
          },
          tags: ['일본어::n2', '동사'],
          action: 'add',
          cards: 4,
          warnings: [],
          errors: []
        },
        {
          row_number: 3,
          fields: {
            f1: '確かめる',
            f2: '',
            f3: '확인하다',
            f4: '',
            f5: '',
            f6: '동사',
            f7: '',
            f8: '',
            f9: ''
          },
          tags: [],
          action: 'error',
          cards: 0,
          warnings: [],
          errors: [{ field_id: 'f2', reason: 'required' }]
        }
      ],
      totals: { notes_to_add: 1, cards_to_create: 4, skipped: 0, errors: 1, warnings: 0 }
    };
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, upload);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, preview);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(
      target,
      new File(['단어,읽는 법,뜻\n見直す,みなおす,다시 검토하다'], 'jlpt.csv', { type: 'text/csv' })
    );
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    const typeSelect = getByLabelText(target, '노트 유형') as HTMLSelectElement;
    await waitFor(() =>
      [...typeSelect.options].some((option) => option.value === 'custom-preview-type')
    );
    fireEvent.change(typeSelect, { target: { value: 'custom-preview-type' } });
    await flush();
    await waitFor(() => target.querySelectorAll('.mapping-row').length === 9);
    clickButton(target, '미리보기');
    await waitFor(() => target.querySelectorAll('tr.preview-row').length === 2);

    const table = target.querySelector<HTMLTableElement>('.preview-table.custom-preview-table');
    expect(table).not.toBeNull();
    expect(
      [...table!.querySelectorAll('thead th')].map((cell) => cell.textContent?.trim())
    ).toEqual(['파일 행', '단어', '읽는 법', '뜻', '생성 카드', '상태']);
    const rows = [...target.querySelectorAll<HTMLTableRowElement>('tr.preview-row')];
    expect(rows[0]?.textContent).toContain('見直す');
    expect(rows[0]?.textContent).toContain('みなおす');
    expect(rows[0]?.textContent).toContain('다시 검토하다');
    expect(rows[0]?.textContent).toContain('4장');
    expect(rows[0]?.textContent).not.toContain('계획을 다시 한번 검토한다.');
    expect(rows[1]?.classList.contains('error-row')).toBe(true);
    expect(rows[1]?.textContent).toContain('비어 있음');
    expect(rows[1]?.textContent).toContain('0장');
    expect(rows[1]?.textContent).toContain('오류 · 읽는 법 누락');
    expect(target.querySelectorAll('.preview-detail-row')).toHaveLength(0);

    const toggle = target.querySelector<HTMLButtonElement>('.more-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent?.trim()).toBe('더 보기');
    fireEvent.click(toggle);
    await flush();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent?.trim()).toBe('접기');
    const detail = target.querySelector<HTMLTableRowElement>('.preview-detail-row');
    expect(detail?.id).toBe('preview-detail-2');
    expect(detail?.textContent).toContain('예문');
    expect(detail?.textContent).toContain('계획을 다시 한번 검토한다.');
    expect(detail?.textContent).toContain('태그');
    expect(detail?.textContent).toContain('일본어::n2, 동사');

    fireEvent.click(toggle);
    await flush();
    expect(target.querySelectorAll('.preview-detail-row')).toHaveLength(0);
  });

  it('offers only the current version for a note type', async () => {
    const runtime = getRuntime();
    const definition = {
      fields: [
        { id: 'f1', name: '앞면', kind: 'markdown' as const, required: true },
        { id: 'f2', name: '뒷면', kind: 'markdown' as const, required: false }
      ],
      sort_field_id: 'f1',
      templates: [
        {
          id: 't1',
          name: '기본',
          mode: 'blocks' as const,
          front: [{ field_id: 'f1', style: 'body' as const }],
          back: [{ field_id: 'f2', style: 'body' as const }]
        }
      ],
      css: ''
    };
    await runtime.db.note_type.put({
      id: 'custom-type',
      name: '사용자 유형',
      current_version_id: 'v2',
      archived_at: null,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: 'device-a',
      server_seq: 5
    });
    await runtime.db.note_type_version.bulkPut([
      {
        id: 'v1',
        type_id: 'custom-type',
        parent_id: null,
        definition,
        created_at: NOW,
        device_id: 'device-a',
        server_seq: 4
      },
      {
        id: 'v2',
        type_id: 'custom-type',
        parent_id: 'v1',
        definition,
        created_at: NOW,
        device_id: 'device-a',
        server_seq: 5
      }
    ]);
    const { api } = apiWith((call) => {
      if (call.method === 'POST') return jsonResponse(201, uploadBody);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));

    const typeSelect = getByLabelText(target, '노트 유형') as HTMLSelectElement;
    expect(typeSelect.value).toBe('basic');
    fireEvent.change(typeSelect, { target: { value: 'custom-type' } });
    await flush();
    expect(target.textContent).toContain('현재 버전 v2');
    expect(target.textContent).not.toContain('대상 버전');
    expect(target.querySelector('select[aria-label="대상 버전"]')).toBeNull();
  });

  it('blocks duplicate and missing required mappings in the settings step', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));

    const previewButton = getByRole(target, 'button', { name: '미리보기' }) as HTMLButtonElement;
    expect(previewButton.disabled).toBe(false);
    const col1 = getByLabelText(target, '열 1 매핑') as HTMLSelectElement;
    const col2 = getByLabelText(target, '열 2 매핑') as HTMLSelectElement;

    fireEvent.change(col1, { target: { value: 'tags' } });
    await flush();
    expect(target.textContent).toContain('필수 필드를 연결하세요: 앞면');
    expect(previewButton.disabled).toBe(true);

    fireEvent.change(col1, { target: { value: 'field:front' } });
    fireEvent.change(col2, { target: { value: 'field:front' } });
    await flush();
    expect(target.textContent).toContain('같은 필드를 두 번 연결할 수 없습니다: 앞면');
    expect(previewButton.disabled).toBe(true);
  });

  it('shows the column limit in the file step and maps 413 columns errors', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST') {
        return jsonResponse(413, {
          error: {
            code: 'payload_too_large',
            message: 'too many columns',
            details: { reason: 'columns', max_columns: IMPORT_MAX_COLUMNS }
          }
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    expect(target.textContent).toContain('10MB');
    expect(target.textContent).toContain('5만 행');
    expect(target.textContent).toContain('500개 열');

    pickFile(target, new File(['a,b'], 'wide.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('열이 500개를 넘습니다'));
    expect(target.textContent).toContain('500개 이하로 나눠 가져와 주세요');
    expect(target.textContent).not.toContain('행이 5만 개를 넘습니다');
  });

  it('shows local size and server 413 errors on the file step', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST') {
        return jsonResponse(413, {
          error: { code: 'payload_too_large', message: 'too large' }
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);

    const big = new File(['x'], 'big.csv', { type: 'text/csv' });
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    pickFile(target, big);
    await flush();
    expect(target.textContent).toContain('파일 크기가 10MB를 넘습니다');
    expect(calls).toHaveLength(0);

    pickFile(target, new File(['a,b'], 'rows.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('최대 10MB·5만 행'));
    expect(calls[0]?.url).toContain('/api/v1/imports?');
    expect(target.textContent).toContain('파일 선택');
  });

  it('returns to settings with remap guidance on a 409 version conflict', async () => {
    const { api, calls } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, previewBody);
      if (call.url.endsWith('/run')) {
        return jsonResponse(409, {
          error: {
            code: 'conflict',
            message: 'version changed',
            details: { current_version_id: 'basic@1' }
          }
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await clickRunWhenReady(target);
    await waitFor(() => (target.textContent ?? '').includes('버전이 변경되었습니다'));

    expect(target.textContent).toContain('다시 매핑하고 미리보기를 받아 주세요');
    expect(target.textContent).toContain('열 매핑');
    expect(target.textContent).not.toContain('노트 미리보기');
    expect(calls.filter((call) => call.url.endsWith('/run'))).toHaveLength(1);
  });

  it('guides syncing when only unsynced local note types exist', async () => {
    await seedOnlyUnsyncedType();
    const { api } = apiWith((call) => {
      if (call.method === 'POST') return jsonResponse(201, uploadBody);
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('동기화된 노트 유형이 없습니다'));
    expect(target.textContent).toContain('지금 동기화');
    const typeSelect = getByLabelText(target, '노트 유형') as HTMLSelectElement;
    expect(typeSelect.options[0]?.disabled).toBe(true);
    expect((getByRole(target, 'button', { name: '미리보기' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('shows sync guidance for a 422 unknown_deck preview error', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) {
        return jsonResponse(422, {
          error: {
            code: 'invalid_input',
            message: 'unknown or deleted deck',
            details: { reason: 'unknown_deck' }
          }
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('대상 덱을 찾을 수 없습니다'));

    expect(target.textContent).toContain('동기화한 뒤 다시 선택해 주세요');
    expect(target.textContent).not.toContain('열 매핑을 확인해 주세요');
  });

  it('shows already_done 409 guidance without version-conflict remap flow', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) {
        return jsonResponse(409, {
          error: {
            code: 'conflict',
            message: 'already done',
            details: { reason: 'already_done' }
          }
        });
      }
      return jsonResponse(500, {});
    });
    const target = mountScreen(api);
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('이미 실행을 마친 임포트 작업'));

    expect(target.textContent).not.toContain('버전이 변경되었습니다');
    expect(target.textContent).toContain('새 파일을 선택해 주세요');
  });

  it('reports a non-idle sync result when clicking now-sync', async () => {
    await seedOnlyUnsyncedType();
    const { api } = apiWith((call) => {
      if (call.method === 'POST') return jsonResponse(201, uploadBody);
      return jsonResponse(500, {});
    });
    const notices: string[] = [];
    const target = mountScreen(api, {
      requestSync: async () => ({ state: 'auth_required' }),
      notify: (message) => notices.push(message)
    });
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('동기화된 노트 유형이 없습니다'));
    clickButton(target, '지금 동기화');
    await waitFor(() => notices.some((message) => message.includes('로그인이 필요합니다')));

    expect(target.textContent).toContain('로그인이 필요합니다');
    expect(target.textContent).toContain('동기화하지 못했습니다');
  });

  it('warns but still navigates to notes when result sync is not idle', async () => {
    const { api } = apiWith((call) => {
      if (call.method === 'POST' && call.url.startsWith('/api/v1/imports?')) {
        return jsonResponse(201, uploadBody);
      }
      if (call.url.endsWith('/preview')) return jsonResponse(200, previewBody);
      if (call.url.endsWith('/run')) return jsonResponse(200, runBody);
      return jsonResponse(500, {});
    });
    const notices: string[] = [];
    const navigated: string[] = [];
    const target = mountScreen(api, {
      requestSync: async () => ({ state: 'offline' }),
      navigateToNotes: async () => {
        navigated.push('notes');
      },
      notify: (message) => notices.push(message)
    });
    pickFile(target, new File(['front,back\na,b'], 'words.csv', { type: 'text/csv' }));
    await waitFor(() => (target.textContent ?? '').includes('가져오기 설정'));
    clickButton(target, '미리보기');
    await waitFor(() => (target.textContent ?? '').includes('노트 미리보기'));
    await clickRunWhenReady(target);
    await waitFor(() => (target.textContent ?? '').includes('노트 1개를 추가했습니다'));
    clickButton(target, '노트 목록으로');
    await waitFor(() => navigated.includes('notes'));

    const warning = notices.find((message) =>
      message.includes('아직 동기화되지 않아 노트가 안 보일 수 있습니다')
    );
    expect(warning).toContain('오프라인');
  });
});
