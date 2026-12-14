// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByLabelText, getByRole } from '@testing-library/dom';
import { INITIAL_SYNC_STATE } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import SettingsScreen from './SettingsScreen.svelte';
import type { SettingsTab } from './model.js';

const NOW = 1_700_000_000_000;

const targets: HTMLElement[] = [];
const instances: ReturnType<typeof mount>[] = [];

async function flush(): Promise<void> {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

async function waitFor(predicate: () => boolean, attempts = 60): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

function mountScreen(tab: SettingsTab = 'general', onTabChange?: (tab: SettingsTab) => void) {
  const target = document.createElement('div');
  document.body.append(target);
  targets.push(target);
  instances.push(
    mount(SettingsScreen, {
      target,
      props: { tab, ontabchange: onTabChange ?? (() => undefined) }
    })
  );
  return target;
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false
    })
  });
  app.init();
});

beforeEach(async () => {
  const runtime = getRuntime();
  await Promise.all([
    runtime.db.settings.clear(),
    runtime.db.outbox.clear(),
    runtime.db.media_cache.clear(),
    runtime.db.sync_state.clear()
  ]);
  await runtime.db.settings.put(defaultSettingsRow(NOW));
  await runtime.db.sync_state.put({ ...INITIAL_SYNC_STATE, device_id: 'device-local' });
  app.online = true;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const instance of instances.splice(0)) await unmount(instance);
  for (const target of targets.splice(0)) target.remove();
});

describe('P07 settings screen (H P07)', () => {
  it('edits general/study settings and saves through the single local write path', async () => {
    const tabChanges: SettingsTab[] = [];
    const target = mountScreen('general', (tab) => tabChanges.push(tab));

    await waitFor(
      () =>
        target.querySelector('input[name="frequency"]') !== null &&
        getByLabelText(target, '시간대') !== null
    );

    const tabs = [...target.querySelectorAll('[role="tab"]')].map((item) =>
      item.textContent?.trim()
    );
    expect(tabs).toEqual(['일반·학습', '노트 유형', '기기·동기화', 'MCP 토큰', '데이터·백업']);

    const often = getByRole(target, 'radio', { name: /자주/ }) as HTMLInputElement;
    expect((getByRole(target, 'radio', { name: /보통/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(often);
    fireEvent.input(getByLabelText(target, '일일 신규 한도'), { target: { value: '35' } });
    fireEvent.input(getByLabelText(target, '시간대'), { target: { value: 'UTC' } });
    fireEvent.input(getByLabelText(target, '학습 단계'), { target: { value: '1d' } });
    await flush();

    expect(target.textContent).toContain('1일 이상');

    const form = target.querySelector('form');
    if (!form) throw new Error('form not mounted');
    fireEvent.submit(form);

    const runtime = getRuntime();
    let row = await runtime.db.settings.get('singleton');
    for (let attempt = 0; attempt < 60 && row?.new_per_day !== 35; attempt += 1) {
      await flush();
      row = await runtime.db.settings.get('singleton');
    }
    expect(row?.desired_retention).toBe(0.94);
    expect(row?.new_per_day).toBe(35);
    expect(row?.timezone).toBe('UTC');
    expect(row?.learning_steps).toBe('1d');

    const ops = await runtime.db.outbox.toArray();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'upsert', entity: 'settings', entity_id: 'singleton' });
    expect(ops[0]!.payload).toMatchObject({
      desired_retention: 0.94,
      new_per_day: 35,
      timezone: 'UTC',
      learning_steps: '1d',
      enable_fuzz: true
    });

    // Invalid range is blocked before writing another outbox op.
    fireEvent.input(getByLabelText(target, '일일 신규 한도'), { target: { value: '-2' } });
    await flush();
    fireEvent.submit(form);
    await waitFor(() => (target.textContent ?? '').includes('0~99999'));
    expect(await runtime.db.outbox.count()).toBe(1);

    fireEvent.click(getByRole(target, 'tab', { name: '기기·동기화' }));
    expect(tabChanges).toEqual(['devices']);
  });

  it('shows local device state offline and the online notice for other devices', async () => {
    const runtime = getRuntime();
    const sha = 'a'.repeat(64);
    await runtime.db.media_cache.put({
      sha256: sha,
      mime: 'image/png',
      size: 10,
      blob: new Blob(['x']),
      uploaded: 0,
      upload_error: 'HTTP 500',
      last_used_at: NOW
    });
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'settings',
      entity_id: 'singleton',
      payload: {},
      client_time: NOW
    });
    await runtime.db.sync_state.put({
      ...INITIAL_SYNC_STATE,
      device_id: 'device-local',
      clock_offset_ms: 90_000
    });
    app.online = false;

    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('업로드 실패 미디어 1개'));

    expect(target.textContent).toContain('이 기기');
    expect(target.textContent).toContain('device-local');
    expect(target.textContent).toContain('1건');
    expect(target.textContent).toContain('HTTP 500');
    expect(target.textContent).toContain('기기 시계가 빠름');
    expect(target.textContent).toContain('인터넷 연결 시 표시');
    const reset = getByRole(target, 'button', { name: '이 기기 초기화' }) as HTMLButtonElement;
    expect(reset.disabled).toBe(true);
  });

  it('lists other devices online and revokes through the devices API', async () => {
    const runtime = getRuntime();
    const devices = [
      {
        id: 'device-local',
        name: 'Phone',
        userAgent: null,
        lastSyncAt: NOW,
        lastServerSeq: 1,
        lastAppliedSeq: 1,
        clockOffsetMs: 0,
        revokedAt: null,
        current: true
      },
      {
        id: 'device-other',
        name: 'Laptop',
        userAgent: null,
        lastSyncAt: NOW - 1000,
        lastServerSeq: 1,
        lastAppliedSeq: 1,
        clockOffsetMs: 0,
        revokedAt: null,
        current: false
      }
    ];
    let listCalls = 0;
    const calls: Array<{ url: string; method?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method });
        if (String(url) === '/api/v1/devices' && (init?.method ?? 'GET') === 'GET') {
          listCalls += 1;
          return new Response(
            JSON.stringify({
              devices:
                listCalls === 1
                  ? devices
                  : devices.map((device) =>
                      device.id === 'device-other' ? { ...device, revokedAt: NOW + 100 } : device
                    )
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (String(url) === '/api/v1/devices/device-other/revoke' && init?.method === 'POST') {
          return new Response(JSON.stringify({ id: 'device-other', revoked_at: NOW + 100 }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        return new Response('{}', { status: 404 });
      })
    );

    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('Laptop'));
    expect(target.textContent).toContain('Phone');
    expect(target.textContent).toContain('이 기기');

    const revoke = getByRole(target, 'button', { name: '폐기' });
    fireEvent.click(revoke);
    await waitFor(() => document.querySelector('[role="dialog"]') !== null);
    const dialog = document.querySelector('[role="dialog"]')!;
    const confirm = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === '폐기'
    );
    if (!confirm) throw new Error('confirm button missing');
    fireEvent.click(confirm);
    await waitFor(() => (target.textContent ?? '').includes('폐기됨'));

    expect(calls.some((call) => call.url === '/api/v1/devices/device-other/revoke')).toBe(true);
    expect(calls.some((call) => call.method === 'POST')).toBe(true);
    expect(await runtime.db.settings.count()).toBe(1);
  });
});
