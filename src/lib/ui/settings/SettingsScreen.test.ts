// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { fireEvent, getByLabelText, getByRole } from '@testing-library/dom';
import { render } from '@testing-library/svelte';
import { INITIAL_SYNC_STATE } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import { seedBuiltinData } from '#lib/client/__fixtures__/testing.js';
import { settingsPayloadSchema } from '#lib/shared/schema/sync.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import { installGuide } from '../state/pwa.svelte.js';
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

async function waitForGeneral(target: HTMLElement): Promise<void> {
  await waitFor(
    () =>
      target.querySelector('input[name="frequency"]') !== null &&
      getByLabelText(target, '시간대') !== null
  );
}

function currentDialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}

function dialogButton(label: string): HTMLButtonElement {
  const button = [...(currentDialog()?.querySelectorAll('button') ?? [])].find(
    (item) => item.textContent?.trim() === label
  );
  if (!button) throw new Error(`dialog button missing: ${label}`);
  return button;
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
  app.toasts = [];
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

    await waitForGeneral(target);

    const tabs = [...target.querySelectorAll('[role="tab"]')].map((item) =>
      item.textContent?.trim()
    );
    expect(tabs).toEqual(['일반·학습', '노트 유형', '기기·동기화', 'MCP·활동 기록', '데이터·백업']);
    expect(
      [...target.querySelectorAll('[role="tab"] .tab-label')].map((item) =>
        item.getAttribute('data-phone-label')
      )
    ).toEqual(['일반 · 학습', '노트 유형', '동기화', 'MCP', '데이터']);
    expect(target.querySelectorAll('.advanced-grid .compact-box')).toHaveLength(6);
    expect(getByLabelText(target, '형제 카드 자동 매장')).toBeTruthy();
    expect(getByRole(target, 'switch', { name: '형제 카드 자동 매장' })).toBeTruthy();
    expect(getByRole(target, 'switch', { name: '간격 흩뜨리기(Fuzz)' })).toBeTruthy();
    expect(
      getByRole(target, 'switch', { name: 'MCP로 만든 노트를 초안(draft)으로 두기' })
    ).toBeTruthy();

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

    // Non-integer input is blocked before writing another outbox op.
    fireEvent.input(getByLabelText(target, '일일 신규 한도'), { target: { value: '1.5' } });
    await flush();
    fireEvent.submit(form);
    await waitFor(() => (target.textContent ?? '').includes('0 이상의 정수로 입력하세요'));
    expect(await runtime.db.outbox.count()).toBe(1);

    fireEvent.click(getByRole(target, 'tab', { name: '기기·동기화' }));
    expect(tabChanges).toEqual(['devices']);
  });

  it('renders NoteTypeList on the types tab regardless of settings loading or error state', async () => {
    const runtime = getRuntime();
    const db = runtime.db;
    await Promise.all([
      db.note_type.clear(),
      db.note_type_version.clear(),
      db.note.clear(),
      db.deck.clear(),
      db.settings.clear()
    ]);
    await seedBuiltinData(db, NOW);

    const rawGet = db.settings.get;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(db.settings, 'get', {
      configurable: true,
      value: async () => {
        await gate;
        return undefined;
      }
    });

    const target = mountScreen('types');
    try {
      await waitFor(() => target.querySelector('.types-page') !== null);
      await waitFor(() => target.querySelectorAll('.builtin-row').length === 4);
      expect(target.querySelector('.skeleton-block')).toBeNull();
      expect(target.textContent).not.toContain('설정을 불러오지 못했습니다');

      release();
      await flush();
      await flush();
      expect(target.querySelector('.types-page')).not.toBeNull();
      expect(target.querySelectorAll('.builtin-row')).toHaveLength(4);
      expect(target.textContent).not.toContain('설정을 불러오지 못했습니다');
    } finally {
      release();
      Object.defineProperty(db.settings, 'get', {
        configurable: true,
        value: rawGet
      });
    }
  });

  it('shows validation errors for invalid legacy settings from storage without crashing', async () => {
    const runtime = getRuntime();
    await runtime.db.settings.put({
      ...defaultSettingsRow(NOW),
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   '
    });
    const target = mountScreen('general');
    await waitForGeneral(target);
    await waitFor(() => (target.textContent ?? '').includes('0 이상의 정수로 입력하세요.'));

    expect((getByLabelText(target, '일일 신규 한도') as HTMLInputElement).value).toBe('-5');
    expect(target.textContent).toContain('1 이상의 정수로 입력하세요.');
    expect(target.textContent).toContain('단계를 하나 이상 입력하세요.');

    const form = target.querySelector('form');
    if (!form) throw new Error('form not mounted');
    fireEvent.submit(form);
    await flush();
    expect(await runtime.db.outbox.count()).toBe(0);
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
    expect(target.textContent).toContain('서버 오류로 미디어를 업로드하지 못했습니다.');
    expect(target.textContent).not.toContain('HTTP 500');
    expect(target.textContent).toContain('기기 시계가 빠름');
    expect(target.textContent).toContain('저장소 사용량');
    expect(target.textContent).toContain('지속 저장');
    expect(target.textContent).toContain('미디어 캐시 상한');
    expect(target.textContent).toContain('500MB');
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

    expect(target.querySelector('button[aria-label="Phone 폐기"]')).toBeNull();
    const revoke = getByRole(target, 'button', { name: 'Laptop 폐기' });
    fireEvent.click(revoke);
    await waitFor(() => currentDialog() !== null);
    fireEvent.click(dialogButton('폐기'));
    await waitFor(() => (target.textContent ?? '').includes('폐기됨'));

    expect(calls.some((call) => call.url === '/api/v1/devices/device-other/revoke')).toBe(true);
    expect(calls.some((call) => call.method === 'POST')).toBe(true);
    expect(await runtime.db.settings.count()).toBe(1);
  });
  it('supports keyboard tab navigation and valid aria-controls targets', async () => {
    const tabChanges: SettingsTab[] = [];
    let resolveNavigation: (() => void) | null = null;
    const ontabchange = (tab: SettingsTab) => {
      tabChanges.push(tab);
      return new Promise<void>((resolve) => {
        resolveNavigation = resolve;
      });
    };
    const view = render(SettingsScreen, {
      props: { tab: 'general' as SettingsTab, ontabchange }
    });
    const target = view.container;
    try {
      await waitForGeneral(target);

      const getTabs = () => [...target.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      const tabs = getTabs();
      expect(tabs.map((item) => item.tabIndex)).toEqual([0, -1, -1, -1, -1]);
      expect(tabs[0]?.classList.contains('active')).toBe(true);
      expect(target.querySelector('.sub')).toBeNull();
      for (const item of tabs) {
        const id = item.getAttribute('aria-controls');
        expect(id).toBeTruthy();
        expect(document.getElementById(id!)).not.toBeNull();
      }

      const move = async (
        key: string,
        fromIndex: number,
        expectedTab: SettingsTab,
        expectedIndex: number
      ) => {
        tabChanges.length = 0;
        resolveNavigation = null;
        const before = getTabs();
        before[fromIndex]!.focus();
        expect(document.activeElement).toBe(before[fromIndex]);

        fireEvent.keyDown(before[fromIndex]!, { key });
        expect(tabChanges).toEqual([expectedTab]);

        // SvelteKit blurs the active element while navigation is pending, then
        // updates the tab prop after the async goto/ontabchange resolves.
        before[fromIndex]!.blur();
        await flush();
        expect(document.activeElement).not.toBe(getTabs()[expectedIndex]);
        expect(resolveNavigation).not.toBeNull();
        resolveNavigation!();
        resolveNavigation = null;

        await view.rerender({ tab: expectedTab });
        await flush();
        expect(document.activeElement).toBe(getTabs()[expectedIndex]);
        expect(getTabs()[expectedIndex]!.tabIndex).toBe(0);
      };

      await move('ArrowRight', 0, 'types', 1);
      await move('End', 1, 'data', 4);
      await move('Home', 4, 'general', 0);
      await move('ArrowLeft', 0, 'data', 4);
    } finally {
      view.unmount();
      target.remove();
    }
  });

  it('shows storage usage, persisted storage state and media cache limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 1024 * 1024, quota: 100 * 1024 * 1024 }),
        persisted: async () => true
      }
    });
    try {
      const target = mountScreen('devices');
      await waitFor(() => (target.textContent ?? '').includes('지속 저장 사용 중'));
      expect(target.textContent).toContain('1MB / 100MB');
      expect(target.textContent).toContain('미디어 캐시 상한');
      expect(target.textContent).toContain('500MB');
    } finally {
      if (originalStorage) {
        Object.defineProperty(navigator, 'storage', originalStorage);
      } else {
        Reflect.deleteProperty(navigator, 'storage');
      }
    }
  });

  it('shows the D05 warning when another tab wrote unsent changes before logout', async () => {
    const runtime = getRuntime();
    const target = mountScreen('general');
    await waitForGeneral(target);

    await runtime.store.write(['note'], async (write) => {
      await write.outbox('upsert', 'note', 'note-other', { id: 'note-other' });
    });
    fireEvent.click(getByRole(target, 'button', { name: '로그아웃' }));
    await waitFor(() => currentDialog() !== null);
    await waitFor(() => (currentDialog()?.textContent ?? '').includes('먼저 동기화하세요'));
    expect(currentDialog()?.textContent).toContain('미전송 변경 1건');
  });

  it('re-checks pending changes before logout confirm and shows the warning instead of deleting', async () => {
    const runtime = getRuntime();
    const target = mountScreen('general');
    await waitForGeneral(target);

    fireEvent.click(getByRole(target, 'button', { name: '로그아웃' }));
    await waitFor(() => currentDialog() !== null);
    expect(currentDialog()?.textContent).not.toContain('먼저 동기화하세요');

    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-late',
      payload: {},
      client_time: NOW
    });
    fireEvent.click(dialogButton('로그아웃'));
    await waitFor(() => (currentDialog()?.textContent ?? '').includes('먼저 동기화하세요'));
    expect(currentDialog()?.textContent).toContain('미전송 변경 1건');
    expect(currentDialog()).not.toBeNull();
    expect(await runtime.db.settings.count()).toBe(1);
  });

  it('re-checks pending changes before device reset confirm and keeps local data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const runtime = getRuntime();
    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('등록된 기기가 없습니다.'));

    fireEvent.click(getByRole(target, 'button', { name: '이 기기 초기화' }));
    await waitFor(() => currentDialog() !== null);
    expect(currentDialog()?.textContent).not.toContain('먼저 동기화하세요');

    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-late',
      payload: {},
      client_time: NOW
    });
    fireEvent.click(dialogButton('초기화'));
    await waitFor(() =>
      (currentDialog()?.textContent ?? '').includes('미전송 변경 1건 · 미디어 0개')
    );
    expect(currentDialog()?.textContent).toContain('주의 · 미전송 데이터 있음');
    expect(currentDialog()?.textContent).toContain('이 기기를 초기화할까요?');
    expect(currentDialog()?.textContent).toContain('먼저 동기화');
    expect(currentDialog()?.textContent).toContain('그래도 초기화');
    expect(currentDialog()).not.toBeNull();
    expect(await runtime.db.settings.count()).toBe(1);
  });

  it('shows the pending-changes D05 warning variant with actual counts and buttons', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const runtime = getRuntime();
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-pending',
      payload: {},
      client_time: NOW
    });
    await runtime.db.media_cache.put({
      sha256: 'b'.repeat(64),
      mime: 'image/png',
      size: 12,
      blob: new Blob(['x']),
      uploaded: 0,
      upload_error: null,
      last_used_at: NOW
    });
    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('등록된 기기가 없습니다.'));

    fireEvent.click(getByRole(target, 'button', { name: '이 기기 초기화' }));
    await waitFor(() => currentDialog() !== null);
    const dialog = currentDialog()!;
    expect(dialog.textContent).toContain('주의 · 미전송 데이터 있음');
    expect(dialog.querySelector('h2')?.textContent).toBe('이 기기를 초기화할까요?');
    expect(dialog.textContent).toContain(
      '이 기기의 로컬 데이터와 로그인 정보가 삭제됩니다. 아직 서버로 전송되지 않은 변경 사항이 남아 있어 먼저 동기화하는 것을 권장합니다.'
    );
    expect(dialog.textContent).toContain(
      '미전송 변경 1건 · 미디어 1개 (초기화 시 이 기기에서 삭제됨)'
    );
    expect(dialog.textContent).toContain(
      '다른 기기 폐기 시에는 해당 기기의 이후 동기화가 즉시 거부됩니다.'
    );
    expect(dialogButton('먼저 동기화')).toBeTruthy();
    expect(dialogButton('취소')).toBeTruthy();
    expect(dialogButton('그래도 초기화')).toBeTruthy();
    fireEvent.click(dialogButton('취소'));
    await waitFor(() => currentDialog() === null);
    expect(await runtime.db.settings.count()).toBe(1);
  });

  it('focuses cancel in the D05 pending reset warning, traps Tab, closes on Esc and restores focus', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const runtime = getRuntime();
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-focus',
      payload: {},
      client_time: NOW
    });
    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('등록된 기기가 없습니다.'));

    const trigger = getByRole(target, 'button', { name: '이 기기 초기화' });
    trigger.focus();
    fireEvent.click(trigger);
    await waitFor(() => currentDialog() !== null);
    await flush();

    const cancel = dialogButton('취소');
    const syncFirst = dialogButton('먼저 동기화');
    const resetAnyway = dialogButton('그래도 초기화');
    expect(document.activeElement).toBe(cancel);

    resetAnyway.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(syncFirst);
    syncFirst.focus();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(resetAnyway);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => currentDialog() === null);
    await flush();
    expect(document.activeElement).toBe(trigger);
    expect(await runtime.db.settings.count()).toBe(1);
  });

  it('changes the theme through the segmented radio buttons', async () => {
    const target = mountScreen('general');
    await waitForGeneral(target);

    const dark = getByRole(target, 'radio', { name: '어둡게' }) as HTMLInputElement;
    fireEvent.click(dark);
    const runtime = getRuntime();
    let row = await runtime.db.settings.get('singleton');
    for (let attempt = 0; attempt < 60 && row?.theme !== 'dark'; attempt += 1) {
      await flush();
      row = await runtime.db.settings.get('singleton');
    }
    expect(row?.theme).toBe('dark');
    expect(app.theme).toBe('dark');
    expect(dark.checked).toBe(true);
    const ops = await runtime.db.outbox.toArray();
    expect(ops.some((op) => op.entity === 'settings' && op.payload.theme === 'dark')).toBe(true);
    await app.setTheme('system');
  });

  it('reloads the other-devices list after coming back online', async () => {
    let listCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url) === '/api/v1/devices' && (init?.method ?? 'GET') === 'GET') {
          listCalls += 1;
          const name = listCalls === 1 ? 'Old Phone' : 'Fresh Phone';
          return new Response(
            JSON.stringify({
              devices: [
                {
                  id: 'device-other',
                  name,
                  userAgent: null,
                  lastSyncAt: NOW,
                  lastServerSeq: 1,
                  lastAppliedSeq: 1,
                  clockOffsetMs: 0,
                  revokedAt: null,
                  current: false
                }
              ]
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('Old Phone'));
    app.online = false;
    await waitFor(() => (target.textContent ?? '').includes('인터넷 연결 시 표시'));
    expect(target.textContent).not.toContain('Old Phone');
    app.online = true;
    await waitFor(() => (target.textContent ?? '').includes('Fresh Phone'));
    expect(listCalls).toBe(2);
  });

  it('merges external row changes into untouched fields and ignores sidebar theme changes for dirty state', async () => {
    const runtime = getRuntime();
    const target = mountScreen('general');
    await waitForGeneral(target);

    fireEvent.input(getByLabelText(target, '일일 신규 한도'), { target: { value: '35' } });
    await flush();
    expect(target.textContent).toContain('저장하지 않은 변경이 있습니다.');

    const row = await runtime.db.settings.get('singleton');
    if (!row) throw new Error('settings row missing');
    await runtime.db.settings.put({
      ...row,
      timezone: 'Europe/Berlin',
      updated_at: NOW + 1000
    });
    runtime.bus.emit(['settings'], 'sync');
    await waitFor(
      () => (getByLabelText(target, '시간대') as HTMLInputElement).value === 'Europe/Berlin'
    );
    expect((getByLabelText(target, '일일 신규 한도') as HTMLInputElement).value).toBe('35');
    expect(target.textContent).toContain('저장하지 않은 변경이 있습니다.');

    const form = target.querySelector('form');
    if (!form) throw new Error('form not mounted');
    fireEvent.submit(form);
    await waitFor(() => !(target.textContent ?? '').includes('저장하지 않은 변경이 있습니다.'));
    const saved = await runtime.db.settings.get('singleton');
    expect(saved?.timezone).toBe('Europe/Berlin');
    expect(saved?.new_per_day).toBe(35);

    await app.setTheme('dark');
    await waitFor(
      () => (getByRole(target, 'radio', { name: '어둡게' }) as HTMLInputElement).checked
    );
    await flush();
    expect(target.textContent).not.toContain('저장하지 않은 변경이 있습니다.');
  });

  it('warns about legacy settings values on load and normalizes them on theme change', async () => {
    const runtime = getRuntime();
    await runtime.db.settings.put({
      ...defaultSettingsRow(NOW),
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   '
    });
    const target = mountScreen('general');
    await waitForGeneral(target);
    await waitFor(() => (target.textContent ?? '').includes('저장 전에 직접 고쳐 주세요'));

    await app.setTheme('dark');
    let row = await runtime.db.settings.get('singleton');
    for (let attempt = 0; attempt < 60 && row?.theme !== 'dark'; attempt += 1) {
      await flush();
      row = await runtime.db.settings.get('singleton');
    }
    expect(row).toMatchObject({
      theme: 'dark',
      new_per_day: 0,
      reviews_per_day: 0,
      maximum_interval: 1,
      leech_threshold: 1,
      learning_steps: '1m 10m',
      relearning_steps: '10m'
    });
    const ops = await runtime.db.outbox.toArray();
    expect(ops).toHaveLength(1);
    expect(settingsPayloadSchema.safeParse(ops[0]!.payload).success).toBe(true);
    expect(ops[0]!.payload).toMatchObject({
      theme: 'dark',
      new_per_day: 0,
      maximum_interval: 1,
      learning_steps: '1m 10m'
    });
    expect(app.toasts.some((toast) => toast.message.includes('허용 범위를 벗어나 조정됨'))).toBe(
      true
    );
  });

  it('keeps local data when the reset dialog goes offline before confirming', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const runtime = getRuntime();
    await runtime.db.deck.put({
      id: 'deck-keep',
      group_name: null,
      name: 'Keep deck',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: null,
      server_seq: 1
    });
    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('등록된 기기가 없습니다.'));

    fireEvent.click(getByRole(target, 'button', { name: '이 기기 초기화' }));
    await waitFor(() => currentDialog() !== null);
    expect(dialogButton('초기화').disabled).toBe(false);

    app.online = false;
    await waitFor(() => dialogButton('초기화').disabled === true);
    expect(currentDialog()?.textContent).toContain('오프라인이라 초기화하지 않음');

    // Even a programmatic event bypassing disabled must not clear the local copy.
    const confirm = dialogButton('초기화');
    confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await flush();
    await flush();

    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
    expect(currentDialog()).not.toBeNull();
  });

  it('saves user-corrected legacy values without an adjustment toast', async () => {
    const runtime = getRuntime();
    await runtime.db.settings.put({
      ...defaultSettingsRow(NOW),
      new_per_day: -5,
      reviews_per_day: -1,
      maximum_interval: 0,
      leech_threshold: 0,
      learning_steps: '',
      relearning_steps: '   '
    });
    const target = mountScreen('general');
    await waitForGeneral(target);
    await waitFor(() => (target.textContent ?? '').includes('저장 전에 직접 고쳐 주세요'));
    expect((target.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      '이 화면에서 테마를 바꾸거나 다른 화면에서 설정을 바꿀 때에도 허용 범위를 벗어난 값은 범위 안으로 조정되어 전송됩니다.'
    );

    fireEvent.input(getByLabelText(target, '일일 신규 한도'), { target: { value: '25' } });
    fireEvent.input(getByLabelText(target, '일일 복습 한도'), { target: { value: '50' } });
    fireEvent.input(getByLabelText(target, '최대 간격(일)'), { target: { value: '30' } });
    fireEvent.input(getByLabelText(target, '거머리 임계값'), { target: { value: '6' } });
    fireEvent.input(getByLabelText(target, '학습 단계'), { target: { value: '1m 10m' } });
    fireEvent.input(getByLabelText(target, '재학습 단계'), { target: { value: '10m' } });
    await flush();

    const form = target.querySelector('form');
    if (!form) throw new Error('form not mounted');
    fireEvent.submit(form);
    let row = await runtime.db.settings.get('singleton');
    for (let attempt = 0; attempt < 60 && row?.new_per_day !== 25; attempt += 1) {
      await flush();
      row = await runtime.db.settings.get('singleton');
    }
    expect(row).toMatchObject({
      new_per_day: 25,
      reviews_per_day: 50,
      maximum_interval: 30,
      leech_threshold: 6,
      learning_steps: '1m 10m',
      relearning_steps: '10m'
    });
    expect(app.toasts.at(-1)?.message).toBe('설정을 저장했습니다.');
    expect(app.toasts.some((toast) => toast.message.includes('허용 범위를 벗어나 조정됨'))).toBe(
      false
    );
    await waitFor(() => !(target.textContent ?? '').includes('저장 전에 직접 고쳐 주세요'));
  });

  it('keeps local data when the reset server sync fails after confirm', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const value = String(url);
        if (value === '/api/v1/devices') {
          return new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        if (value.startsWith('/api/v1/sync/pull')) {
          return new Response(
            JSON.stringify({ error: { code: 'internal', message: 'server down' } }),
            { status: 503, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );
    const runtime = getRuntime();
    await runtime.db.deck.put({
      id: 'deck-keep',
      group_name: null,
      name: 'Keep deck',
      description: '',
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
      device_id: null,
      server_seq: 1
    });
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'note',
      entity_id: 'note-keep',
      payload: {},
      client_time: NOW
    });
    const target = mountScreen('devices');
    await waitFor(() => (target.textContent ?? '').includes('등록된 기기가 없습니다.'));

    fireEvent.click(getByRole(target, 'button', { name: '이 기기 초기화' }));
    await waitFor(() => currentDialog() !== null);
    expect(currentDialog()?.textContent).toContain('미전송 변경 1건 · 미디어 0개');
    fireEvent.click(dialogButton('그래도 초기화'));
    await waitFor(() =>
      (currentDialog()?.textContent ?? '').includes(
        '서버 동기화에 실패해 초기화하지 않음. 로컬 데이터는 그대로 유지됩니다.'
      )
    );
    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
    expect(await runtime.db.outbox.count()).toBe(1);
    expect(currentDialog()).not.toBeNull();
  });

  it('connects the data tab to ops status read-only without internal milestone labels', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/v1/ops/status') {
          return new Response(
            JSON.stringify({
              last_backup_at: null,
              last_backup_size_bytes: null,
              last_backup_attempt_at: NOW,
              last_backup_error_at: null,
              last_purge_at: NOW,
              last_purge_error_at: null,
              usage_bytes: { db: 1024, media: 2048, backups: 4096 }
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ devices: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      })
    );
    const target = mountScreen('data');
    await waitFor(() => (target.textContent ?? '').includes('백업 기록 없음'));
    const onlineText = target.textContent ?? '';
    expect(onlineText).toContain('CSV / TSV 임포트');
    expect(onlineText).toContain('임포트 시작 →');
    expect(onlineText).toContain('자동 백업 및 저장소 용량');
    expect(onlineText).toContain('백업을 확인하세요');
    expect(onlineText).toContain('아직 백업 기록이 없습니다.');
    expect(onlineText).toContain('SQLite DB');
    expect(onlineText).toContain('미디어 저장소');
    expect(onlineText).toContain('1KB');
    expect(onlineText).toContain('2KB');
    expect(onlineText).toContain('4KB');
    expect(onlineText).toContain('백업·정리 상세');
    expect(onlineText).toContain('마지막 백업 시도');
    expect(onlineText).toContain('마지막 백업 실패');
    expect(onlineText).toContain('마지막 정리');
    expect(onlineText).toContain('백업 용량');
    expect(onlineText).toContain('전체 JSON 내보내기');
    expect(onlineText).toContain('서버 복구 절차 안내');
    expect(onlineText).toContain('restore-backup.mjs');
    expect(onlineText).not.toContain('준비 중');
    expect(onlineText).not.toMatch(/M4|M6/);

    app.online = false;
    for (const instance of instances.splice(0)) await unmount(instance);
    const offline = mountScreen('data');
    await waitFor(() => (offline.textContent ?? '').includes('인터넷 연결 시 표시'));
    const offlineText = offline.textContent ?? '';
    expect(offlineText).toContain('CSV/TSV 임포트는 인터넷 연결 시 사용할 수 있습니다.');
    expect(offlineText).not.toMatch(/M4|M6/);
    expect(instances.length).toBe(1);
  });

  it('shows D09 install guide and requests persistent storage when supported', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
      )
    );
    const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    const persist = vi.fn(async () => true);
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 1024, quota: 2048 }),
        persisted: async () => false,
        persist
      }
    });
    try {
      const target = mountScreen('devices');
      await waitFor(() => (target.textContent ?? '').includes('지속 저장 미요청'));
      expect(target.querySelector('#install-guide')).not.toBeNull();
      expect(target.textContent).toContain('앱 설치');
      fireEvent.click(getByRole(target, 'button', { name: '지속 저장 요청' }));
      await waitFor(() => (target.textContent ?? '').includes('지속 저장을 허용했습니다.'));
      expect(persist).toHaveBeenCalledTimes(1);
      expect(target.textContent).toContain('지속 저장 사용 중');
    } finally {
      if (originalStorage) {
        Object.defineProperty(navigator, 'storage', originalStorage);
      } else {
        Reflect.deleteProperty(navigator, 'storage');
      }
    }
  });

  it('shows the iPhone/iPad share-to-home-screen guidance in D09 on iOS', async () => {
    installGuide.platform = 'ios';
    installGuide.standalone = false;
    try {
      const target = mountScreen('devices');
      await waitFor(() => (target.textContent ?? '').includes('iPhone · iPad'));
      const card = target.querySelector('#install-guide');
      expect(card?.textContent).toContain('Safari의 공유 버튼');
      expect(card?.textContent).toContain('홈 화면에 추가');
      expect(card?.textContent).not.toContain('지속 저장 요청');
    } finally {
      installGuide.reset();
    }
  });

  it('omits the persist request quietly when storage.persist is unsupported', async () => {
    const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: async () => ({ usage: 1024, quota: 2048 }),
        persisted: async () => false
      }
    });
    try {
      const target = mountScreen('devices');
      await waitFor(() => (target.textContent ?? '').includes('지속 저장 미요청'));
      expect(target.querySelector('#install-guide')).not.toBeNull();
      expect(target.querySelector('#install-guide button')).toBeNull();
      expect(target.textContent).not.toContain('지속 저장 요청');
    } finally {
      if (originalStorage) {
        Object.defineProperty(navigator, 'storage', originalStorage);
      } else {
        Reflect.deleteProperty(navigator, 'storage');
      }
    }
  });
});
