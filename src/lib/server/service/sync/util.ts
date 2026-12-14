/** Shared helpers for sync handlers (F 5절, B 3절). */
import { sha256Bytes } from '../../../core/ids/sha256.js';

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

/** `core/text.normalizeTag` equivalent used until t3g's module lands (I 3절). */
export function normalizeTag(tag: string): string {
  return tag
    .normalize('NFC')
    .toLowerCase()
    .split('::')
    .map((part) => part.trim().replace(/\s+/g, '_'))
    .join('::');
}

/** `core/text.normalizeGroupName` equivalent (B 3절). */
export function normalizeGroupName(name: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

function normalizeSortText(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Duplicate-check checksum from `sort_text` (B 3절, E 2절): SHA-256 of the
 * normalized text, first 8 bytes as a signed 53-bit integer.
 */
export async function checksumOf(sortText: string): Promise<number> {
  const digest = await sha256Bytes(new TextEncoder().encode(normalizeSortText(sortText)));
  const view = new DataView(digest.buffer, digest.byteOffset, 8);
  return Number(BigInt.asIntN(53, view.getBigInt64(0)));
}

/** Case-insensitive deck name key inside one group (B 3절). */
export function deckNameKey(groupName: string | null, name: string): string {
  return `${groupName ?? ''}\u0000${name.trim().toLowerCase()}`;
}
