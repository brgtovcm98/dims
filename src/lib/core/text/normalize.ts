/**
 * Normalization shared by the server and browser (I 3절 `core/text`).
 *
 * - `checksum(sortText)` feeds `note.checksum` for import duplicate checks.
 * - `normalizeTag(tag)` is the key of `note_tag` (B 3절).
 * - `normalizeGroupName(name)` is the `deck.group_name` rule (B 3절).
 *
 * Pure TypeScript: no Node, SvelteKit or DB imports.
 */
import { sha256Bytes } from '../ids/sha256.js';

/** NFC, trimmed, single-spaced and lowercased. */
export function normalizeSortText(sortText: string): string {
  return sortText.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * SHA-256 of the normalized sort text, truncated to a signed 53-bit integer so
 * it fits both SQLite `integer` and IndexedDB `number` (I 3절).
 */
export async function checksum(sortText: string): Promise<number> {
  const digest = await sha256Bytes(new TextEncoder().encode(normalizeSortText(sortText)));

  let value = 0n;
  for (const byte of digest.slice(0, 8)) {
    value = (value << 8n) | BigInt(byte);
  }
  return Number(BigInt.asIntN(53, value));
}

/**
 * Lowercase, trimmed, whitespace to `_`, and `::` segments trimmed.
 * Empty segments are dropped so `a::` and `::a` normalize to `a`.
 */
export function normalizeTag(tag: string): string {
  return tag
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .split('::')
    .map((segment) => segment.trim().replace(/\s+/g, '_'))
    .filter((segment) => segment.length > 0)
    .join('::');
}

/** Trimmed group name; an empty value becomes `null` (B `deck`). */
export function normalizeGroupName(name: string | null | undefined): string | null {
  if (typeof name !== 'string') {
    return null;
  }
  const trimmed = name.normalize('NFC').trim();
  return trimmed.length === 0 ? null : trimmed;
}
