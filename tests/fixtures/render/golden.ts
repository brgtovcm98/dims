// Test-only golden-file helper — lives outside `core` so `core` stays pure
// TypeScript (AGENTS.md). Only `core/render` tests consume it.
import { expect } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GOLDEN_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'src',
  'lib',
  'core',
  'render',
  '__golden__'
);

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
