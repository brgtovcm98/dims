// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { finishLogout } from './actions.js';

describe('logout (J 8절, F 6절)', () => {
  it('calls POST logout when online, then deletes the local database and navigates', async () => {
    localStorage.setItem('dims-device-change', '{"from":"a","to":"b"}');
    const order: string[] = [];
    await finishLogout({
      db: {
        async delete() {
          order.push('delete');
        }
      },
      online: true,
      logout: async () => {
        order.push('logout');
      },
      stop: () => order.push('stop'),
      navigate: (path) => order.push(`navigate:${path}`)
    });

    expect(order).toEqual(['logout', 'stop', 'delete', 'navigate:/login']);
    expect(localStorage.getItem('dims-device-change')).toBeNull();
  });

  it('skips the server call when offline but still clears the local copy', async () => {
    const order: string[] = [];
    await finishLogout({
      db: {
        async delete() {
          order.push('delete');
        }
      },
      online: false,
      logout: async () => {
        order.push('logout');
      },
      navigate: (path) => order.push(`navigate:${path}`)
    });

    expect(order).toEqual(['delete', 'navigate:/login']);
  });
});
