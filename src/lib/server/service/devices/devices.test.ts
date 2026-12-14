import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { auditLog, device, session } from '../../db/schema.js';
import { seedTestSession } from '../../auth/testing.js';
import { pushSync } from '../sync/push.js';
import { SYNC_PROTOCOL } from '../../../shared/limits.js';
import { listDevices, revokeDevice } from './index.js';
import type { ServiceContext } from '../context.js';

const NOW = Date.parse('2026-06-02T10:00:00.000Z');

let current: TestDatabase | undefined;

afterEach(() => {
  current?.cleanup();
  current = undefined;
});

async function setup(): Promise<{ db: TestDatabase; ctx: ServiceContext }> {
  current = createTestDatabase(NOW);
  await seedTestSession(current.db, {
    now: NOW,
    deviceId: 'device-a',
    token: 'token-a',
    name: 'Phone'
  });
  await seedTestSession(current.db, {
    now: NOW,
    deviceId: 'device-b',
    token: 'token-b',
    name: 'Laptop'
  });
  return {
    db: current,
    ctx: { db: current.db, now: NOW, actor: 'ui', deviceId: 'device-a' }
  };
}

describe('devices service (F 6절, I 5절)', () => {
  it('lists the current device first and includes revoked devices', async () => {
    const { db, ctx } = await setup();
    db.db
      .update(device)
      .set({ lastSyncAt: NOW - 1_000 })
      .where(eq(device.id, 'device-b'))
      .run();
    db.db.update(device).set({ revokedAt: NOW }).where(eq(device.id, 'device-b')).run();

    const result = listDevices(ctx, 'device-a');
    expect(result.devices.map((item) => item.id)).toEqual(['device-a', 'device-b']);
    expect(result.devices[0]).toMatchObject({ id: 'device-a', current: true, revokedAt: null });
    expect(result.devices[1]).toMatchObject({
      id: 'device-b',
      current: false,
      name: 'Laptop',
      lastSyncAt: NOW - 1_000,
      revokedAt: NOW
    });
  });

  it('revokes, audits once and keeps the sessions (403 on next sync)', async () => {
    const { db, ctx } = await setup();
    const sessionsBefore = db.db.select().from(session).all().length;

    const revoked = revokeDevice(ctx, 'device-b');
    expect(revoked.revokedAt).toBe(NOW);
    expect(db.db.select().from(session).all()).toHaveLength(sessionsBefore);

    const audits = db.db.select().from(auditLog).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'ui',
      action: 'device_revoke',
      targetIds: ['device-b']
    });

    const again = revokeDevice({ ...ctx, now: NOW + 1_000 }, 'device-b');
    expect(again.revokedAt).toBe(NOW);
    expect(db.db.select().from(auditLog).all()).toHaveLength(1);

    await expect(
      pushSync(
        { db: db.db, now: NOW + 2_000, deviceId: 'device-b' },
        {
          protocol: SYNC_PROTOCOL,
          device_id: 'device-b',
          ack_seq: 0,
          ops: []
        }
      )
    ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  });

  it('rejects revoking the current device with conflict without auditing or revoking it', async () => {
    const { db, ctx } = await setup();
    expect(() => revokeDevice(ctx, 'device-a')).toThrow(
      expect.objectContaining({ code: 'conflict', status: 409 })
    );
    expect(
      db.db.select().from(device).where(eq(device.id, 'device-a')).get()?.revokedAt
    ).toBeNull();
    expect(db.db.select().from(auditLog).all()).toHaveLength(0);

    // Another device can still be revoked by the current session.
    expect(revokeDevice(ctx, 'device-b').revokedAt).toBe(NOW);
  });

  it('answers not_found for an unknown device', async () => {
    const { ctx } = await setup();
    expect(() => revokeDevice(ctx, 'missing')).toThrow(
      expect.objectContaining({ code: 'not_found', status: 404 })
    );
  });
});
