/** SHA-256 helpers shared by server and browser (I 3절). */

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const input = new Uint8Array(bytes);
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await sha256Bytes(bytes);
  const hex: string[] = [];
  for (const byte of digest) {
    hex.push(byte.toString(16).padStart(2, '0'));
  }
  return hex.join('');
}

export async function sha256HexOfText(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}
