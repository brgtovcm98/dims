/**
 * UUIDv5 (SHA-1, name-based) for deterministic card IDs (B 4절, I 3절).
 *
 * The namespace below is a fixed application constant. It must never change:
 * changing it changes every built-in card ID and breaks sync between devices.
 */
import { formatUuid } from './uuidv7.js';

export const DIMS_CARD_NAMESPACE = 'c2f1a3b4-5d6e-4f70-8a9b-0c1d2e3f4a5b';

function parseUuid(uuid: string): Uint8Array {
  const hex = uuid.replaceAll('-', '');
  if (hex.length !== 32 || /[^0-9a-f]/i.test(hex)) {
    throw new Error(`invalid uuid: ${uuid}`);
  }
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export async function uuidv5(namespace: string, name: string): Promise<string> {
  const namespaceBytes = parseUuid(namespace);
  const nameBytes = new TextEncoder().encode(name);
  const input = new Uint8Array(namespaceBytes.length + nameBytes.length);
  input.set(namespaceBytes, 0);
  input.set(nameBytes, namespaceBytes.length);

  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', input));
  const bytes = digest.slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytes);
}

export function cardId(noteId: string, cardOrd: number): Promise<string> {
  return uuidv5(DIMS_CARD_NAMESPACE, `${noteId}:${cardOrd}`);
}

export function customCardId(noteId: string, templateId: string): Promise<string> {
  return uuidv5(DIMS_CARD_NAMESPACE, `${noteId}:template:${templateId}`);
}
