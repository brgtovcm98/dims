// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_SYNC_STATE } from '#lib/client/index.js';
import { defaultSettingsRow } from '#lib/client/db/mappers.js';
import { getRuntime } from '../runtime.js';
import { app } from '../state/app.svelte.js';
import { SettingsState } from './state.svelte.js';

const NOW = 1_700_000_000_000;

beforeEach(async () => {
  const runtime = getRuntime();
  await Promise.all([
    runtime.db.settings.clear(),
    runtime.db.deck.clear(),
    runtime.db.outbox.clear(),
    runtime.db.media_cache.clear(),
    runtime.db.sync_state.clear()
  ]);
  await runtime.db.settings.put(defaultSettingsRow(NOW));
  await runtime.db.deck.put({
    id: 'deck-keep',
    group_name: null,
    name: 'Keep',
    description: '',
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    device_id: null,
    server_seq: 1
  });
  await runtime.db.sync_state.put({ ...INITIAL_SYNC_STATE, device_id: 'device-local' });
  app.online = true;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  app.online = true;
});

describe('SettingsState error copy (M-7)', () => {
  it('maps legacy stored English upload errors and sync errors to Korean while keeping details internal', async () => {
    const runtime = getRuntime();
    await runtime.db.media_cache.put({
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      size: 4,
      blob: new Blob(['data']),
      uploaded: 0,
      upload_error: 'Failed to fetch',
      last_used_at: NOW
    });
    const previous = app.status;
    app.status = {
      ...previous,
      errors: ['reset pull: HTTP 503']
    };
    try {
      const state = new SettingsState();
      await state.reload();
      expect(state.failedMedia[0]?.error).toMatch(/[가-힣]/);
      expect(state.failedMedia[0]?.error).not.toContain('Failed to fetch');
      expect(state.failedMedia[0]?.detail).toBe('Failed to fetch');
      expect(state.syncErrors).toEqual(['동기화하지 못했습니다. 잠시 후 다시 시도해 주세요.']);
      expect(state.syncErrors.join(' ')).not.toContain('HTTP');
    } finally {
      app.status = previous;
    }
  });
});

describe('SettingsState.resetDevice guards (F 6절)', () => {
  it('returns offline before clearing anything when app.online is false', async () => {
    const runtime = getRuntime();
    app.online = false;
    const state = new SettingsState();
    const outcome = await state.resetDevice({ changes: 0, media: 0 });
    expect(outcome).toEqual({ status: 'offline' });
    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
  });

  it('returns pending_changed before clearing when unsent counts changed', async () => {
    const runtime = getRuntime();
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'settings',
      entity_id: 'singleton',
      payload: {},
      client_time: NOW
    });
    const state = new SettingsState();
    const outcome = await state.resetDevice({ changes: 0, media: 0 });
    expect(outcome).toEqual({
      status: 'pending_changed',
      pendingChanges: 1,
      pendingMedia: 0
    });
    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
    expect(await runtime.db.outbox.count()).toBe(1);
  });

  it('returns unavailable before clearing when the server preflight fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('server down');
      })
    );
    const runtime = getRuntime();
    const state = new SettingsState();
    const outcome = await state.resetDevice({ changes: 0, media: 0 });
    expect(outcome).toMatchObject({ status: 'unavailable', offline: true });
    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
  });

  it('keeps the local copy and outbox when the full pull fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        if (String(url) === '/api/v1/devices') {
          return new Response(JSON.stringify({ devices: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        if (String(url).startsWith('/api/v1/sync/pull')) {
          return new Response(
            JSON.stringify({ error: { code: 'internal', message: 'server down' } }),
            { status: 503, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );
    const runtime = getRuntime();
    await runtime.db.outbox.put({
      device_seq: 1,
      kind: 'upsert',
      entity: 'settings',
      entity_id: 'singleton',
      payload: {},
      client_time: NOW
    });
    await runtime.db.media_cache.put({
      sha256: 'a'.repeat(64),
      mime: 'image/png',
      size: 4,
      blob: new Blob(['data']),
      uploaded: 0,
      upload_error: null,
      last_used_at: NOW
    });
    const state = new SettingsState();
    const outcome = await state.resetDevice({ changes: 1, media: 1 });
    expect(outcome).toMatchObject({ status: 'sync_failed' });
    if (outcome.status !== 'sync_failed') throw new Error('expected sync_failed');
    expect(['error', 'offline']).toContain(outcome.sync.state);
    expect(await runtime.db.settings.count()).toBe(1);
    expect(await runtime.db.deck.get('deck-keep')).toBeDefined();
    expect(await runtime.db.outbox.count()).toBe(1);
    expect(await runtime.db.media_cache.get('a'.repeat(64))).toBeDefined();
  });
});
