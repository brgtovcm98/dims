import { describe, expect, it, vi } from 'vitest';
import { recheckOnline } from './online.js';

describe('recheckOnline (C7)', () => {
  it('reloads the screen only when the network is available', () => {
    const reload = vi.fn();
    const setOnline = vi.fn();

    const onlineResult = recheckOnline({
      readOnline: () => true,
      reload,
      setOnline
    });
    expect(onlineResult).toBe(true);
    expect(setOnline).toHaveBeenCalledWith(true);
    expect(reload).toHaveBeenCalledTimes(1);

    const offlineReload = vi.fn();
    const offlineSetOnline = vi.fn();
    const offlineResult = recheckOnline({
      readOnline: () => false,
      reload: offlineReload,
      setOnline: offlineSetOnline
    });
    expect(offlineResult).toBe(false);
    expect(offlineSetOnline).toHaveBeenCalledWith(false);
    expect(offlineReload).not.toHaveBeenCalled();
  });
});
