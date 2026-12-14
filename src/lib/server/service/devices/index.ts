/**
 * Device listing and revocation (E 4절, F 6절, I 5절 devices).
 *
 * Revoking sets `revoked_at` and writes `audit_log`; the device's sessions are
 * deliberately kept so a request with an old cookie can be answered `403`
 * (device revoked) instead of `401` (login expired).
 */
import { desc, eq } from 'drizzle-orm';
import { uuidv7 } from '../../../core/ids/uuidv7.js';
import { auditLog, device } from '../../db/schema.js';
import type { ServiceContext } from '../context.js';
import { DomainError } from '../errors.js';

export interface DeviceSummary {
  id: string;
  name: string;
  userAgent: string | null;
  lastSyncAt: number | null;
  lastServerSeq: number;
  lastAppliedSeq: number;
  clockOffsetMs: number;
  revokedAt: number | null;
  /** True for the device that made this request. */
  current: boolean;
}

export interface DeviceListResult {
  devices: DeviceSummary[];
}

function toSummary(row: typeof device.$inferSelect, currentDeviceId: string): DeviceSummary {
  return {
    id: row.id,
    name: row.name,
    userAgent: row.userAgent,
    lastSyncAt: row.lastSyncAt,
    lastServerSeq: row.lastServerSeq,
    lastAppliedSeq: row.lastAppliedSeq,
    clockOffsetMs: row.clockOffsetMs,
    revokedAt: row.revokedAt,
    current: row.id === currentDeviceId
  };
}

export function listDevices(ctx: ServiceContext, currentDeviceId: string): DeviceListResult {
  const rows = ctx.db.select().from(device).orderBy(desc(device.lastSyncAt)).all();
  const devices = rows
    .map((row) => toSummary(row, currentDeviceId))
    .sort((left, right) => {
      if (left.current !== right.current) return left.current ? -1 : 1;
      const leftSync = left.lastSyncAt ?? -1;
      const rightSync = right.lastSyncAt ?? -1;
      return rightSync - leftSync || left.name.localeCompare(right.name);
    });

  return { devices };
}

export function revokeDevice(ctx: ServiceContext, deviceId: string): DeviceSummary {
  if (ctx.deviceId && ctx.deviceId === deviceId) {
    throw new DomainError('conflict', 'cannot revoke the current device', {
      reason: 'current_device'
    });
  }
  const row = ctx.db.select().from(device).where(eq(device.id, deviceId)).get();
  if (!row) {
    throw new DomainError('not_found', `device not found: ${deviceId}`);
  }

  if (row.revokedAt === null) {
    ctx.db.transaction((tx) => {
      const revokedAt = ctx.now;
      tx.update(device).set({ revokedAt }).where(eq(device.id, deviceId)).run();
      tx.insert(auditLog)
        .values({
          id: uuidv7(ctx.now),
          createdAt: ctx.now,
          actor: 'ui',
          tokenId: null,
          action: 'device_revoke',
          targetIds: [deviceId],
          summary: 'device revoked'
        })
        .run();
    });
  }

  const updated = ctx.db.select().from(device).where(eq(device.id, deviceId)).get();
  if (!updated) {
    throw new DomainError('not_found', `device not found: ${deviceId}`);
  }
  return toSummary(updated, ctx.deviceId ?? '');
}
