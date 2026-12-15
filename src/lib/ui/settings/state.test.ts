// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  app.online = true;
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
});
