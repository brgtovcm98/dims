// Test-only golden-file helper — never import this from production code.
// Node APIs are allowed here because only *.test.ts files consume it and
// nothing from `src/` imports `__fixtures__/`.
import { expect } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '__golden__');

/**
 * Golden files live under `__golden__/`. Run
 * `UPDATE_GOLDEN=1 npx vitest run src/lib/core/render` only when the expected
 * output change is intentional, then review the diff before committing.
 */
export function expectGolden(name: string, value: unknown): void {
  const file = join(GOLDEN_DIR, `${name}.json`);
  const serialized = `${JSON.stringify(value, null, 2)}\n`;

  if (process.env.UPDATE_GOLDEN === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, serialized, 'utf8');
  }

  const expected = JSON.parse(readFileSync(file, 'utf8'));
  expect(expected).toEqual(value);
}
