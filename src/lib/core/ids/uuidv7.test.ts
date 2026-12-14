import { describe, expect, it } from 'vitest';
import { resetUuidv7StateForTest, uuidv7 } from './uuidv7.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidv7', () => {
  it('sets version 7 and RFC variant bits', () => {
    resetUuidv7StateForTest();
    expect(uuidv7(1_700_000_000_000)).toMatch(UUID_V7_PATTERN);
  });

  it('is strictly increasing within the same millisecond', () => {
    resetUuidv7StateForTest();
    const ids = Array.from({ length: 5_000 }, () => uuidv7(1_700_000_000_000));
    const sorted = [...ids].sort();
    expect(ids).toEqual(sorted);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps increasing across milliseconds', () => {
    resetUuidv7StateForTest();
    const first = uuidv7(1_700_000_000_000);
    const second = uuidv7(1_700_000_000_001);
    expect(second > first).toBe(true);
  });
});
