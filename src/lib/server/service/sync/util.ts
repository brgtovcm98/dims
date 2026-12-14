/** Shared helpers for sync handlers (F 5절, B 3절). */
export interface LwwRow {
  updatedAt: number;
  deviceId: string | null;
}

/**
 * Row-level LWW: later `updated_at` wins; equal timestamps fall back to the
 * lexicographically larger `device_id` so every server run agrees (I 5절).
 */
export function incomingWins(incoming: LwwRow, existing: LwwRow | undefined): boolean {
  if (!existing) return true;
  if (incoming.updatedAt !== existing.updatedAt) {
    return incoming.updatedAt > existing.updatedAt;
  }
  return (incoming.deviceId ?? '') > (existing.deviceId ?? '');
}

/** Case-insensitive deck name key inside one group (B 3절). */
export function deckNameKey(groupName: string | null, name: string): string {
  return `${groupName ?? ''}\u0000${name.trim().toLowerCase()}`;
}
