import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { getRuntime } from '../runtime.js';
import { getNoteScreenStore } from './store.js';
import { upsertDeckLocally } from '../../client/write/actions/entities.js';

describe('note screen store (J 5절)', () => {
  it('uses the runtime store so writes ride the bus and the sync debounce', async () => {
    const runtime = getRuntime();

    // One write-path instance for the whole app, with bus + scheduleSync wired.
    expect(getNoteScreenStore()).toBe(runtime.store);

    const notifySpy = vi.spyOn(runtime.triggers, 'notifyWrite');
    const busMessages: Array<{ tables: readonly string[]; origin: string }> = [];
    const unsubscribe = runtime.bus.subscribe((message) => busMessages.push(message));

    await upsertDeckLocally(getNoteScreenStore(), {
      id: 'deck-note-screen',
      groupName: null,
      name: 'Note screen deck'
    });

    // The same transaction emits a bus event and schedules the 1-second
    // debounced sync (the debounce itself is covered by triggers.test.ts).
    expect(
      busMessages.some((message) => message.origin === 'local' && message.tables.includes('deck'))
    ).toBe(true);
    expect(notifySpy).toHaveBeenCalledTimes(1);

    unsubscribe();
    notifySpy.mockRestore();
  });
});
