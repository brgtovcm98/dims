import { describe, expect, it } from 'vitest';
import { cardId, customCardId, uuidv5 } from './uuidv5.js';
import { sha256HexOfText } from './sha256.js';

const DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

describe('uuidv5', () => {
  it('matches the RFC 4122 DNS example vector', async () => {
    await expect(uuidv5(DNS_NAMESPACE, 'example.com')).resolves.toBe(
      'cfbff0d1-9375-5685-968c-48ce8b15ae17'
    );
  });

  it('derives stable built-in and custom card IDs', async () => {
    const builtin = await cardId('note-1', 0);
    const custom = await customCardId('note-1', 'template-1');
    expect(builtin).not.toBe(custom);
    await expect(cardId('note-1', 0)).resolves.toBe(builtin);
    expect(builtin).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });
});

describe('sha256', () => {
  it('hashes known values', async () => {
    await expect(sha256HexOfText('')).resolves.toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    await expect(sha256HexOfText('abc')).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });
});
