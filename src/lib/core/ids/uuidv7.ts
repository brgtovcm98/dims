/**
 * Monotonic UUIDv7 generator (B 1절, I 3절).
 *
 * Layout: 48-bit Unix milliseconds, 12-bit counter, 62 random bits with the
 * UUID version/variant bits set. The counter keeps IDs increasing within the
 * same millisecond; when it overflows, the timestamp is advanced by 1 ms.
 */

const MAX_COUNTER = 0xfff;

let lastTimestamp = -1;
let counter = 0;

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function uuidv7(now: number): string {
  const bytes = randomBytes(16);

  let timestamp = Math.floor(now);
  if (timestamp > lastTimestamp) {
    lastTimestamp = timestamp;
    counter = ((bytes[6] & 0x0f) << 8) | bytes[7];
  } else {
    timestamp = lastTimestamp;
    counter += 1;
    if (counter > MAX_COUNTER) {
      timestamp += 1;
      lastTimestamp = timestamp;
      counter = 0;
    }
  }

  bytes[0] = (timestamp / 2 ** 40) & 0xff;
  bytes[1] = (timestamp / 2 ** 32) & 0xff;
  bytes[2] = (timestamp / 2 ** 24) & 0xff;
  bytes[3] = (timestamp / 2 ** 16) & 0xff;
  bytes[4] = (timestamp / 2 ** 8) & 0xff;
  bytes[5] = timestamp & 0xff;

  bytes[6] = 0x70 | ((counter >> 8) & 0x0f);
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | (bytes[8] & 0x3f);

  return formatUuid(bytes);
}

export function formatUuid(bytes: Uint8Array): string {
  const hex: string[] = [];
  for (const byte of bytes) {
    hex.push(byte.toString(16).padStart(2, '0'));
  }
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join('')
  ].join('-');
}

/** For tests only. Resets the in-process monotonic state. */
export function resetUuidv7StateForTest(): void {
  lastTimestamp = -1;
  counter = 0;
}
