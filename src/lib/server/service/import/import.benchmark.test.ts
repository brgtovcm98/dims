import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_MAX_ROWS } from '../../../shared/limits.js';
import type { ImportOptions } from '../../../shared/schema/import.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { createTestDatabase, type TestDatabase } from '../../db/testing.js';
import { run, upload, type ImportContext } from './index.js';

const BENCH = process.env.DIMS_BENCH === '1';
const NOW = Date.parse('2026-06-01T00:00:00.000Z');

const options: ImportOptions = {
  delimiter: 'auto',
  has_header: true,
  notetype_id: 'basic',
  version_id: 'basic@1',
  deck_id: 'bench-deck',
  tags: [],
  mapping: [
    { kind: 'field', field_id: 'front' },
    { kind: 'field', field_id: 'back' }
  ],
  duplicate: 'skip'
};

function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * 50,000-row import benchmark only (DIMS_BENCH=1). Reports wall time and an
 * approximate peak heap (sampled during async phases + post-run heap). No
 * tight assertion is made; it is tracked for regression comparison.
 */
describe.skipIf(!BENCH)('50k-row import run benchmark', () => {
  let current: TestDatabase;
  let ctx: ImportContext;

  beforeEach(() => {
    current = createTestDatabase(NOW - 100_000);
    const base: ServiceContext = {
      db: current.db,
      now: NOW,
      actor: 'ui',
      deviceId: 'device-a'
    };
    ctx = { ...base, dataDir: join(current.dir, 'data') };
    createDeck(ctx, { id: 'bench-deck', name: 'Benchmark deck' });
  });

  afterEach(() => {
    current.cleanup();
  });

  it('logs run time and approximate peak memory for 50,000 rows', async () => {
    const rows = ['front,back'];
    for (let index = 0; index < IMPORT_MAX_ROWS; index += 1) {
      rows.push(`front ${index},back ${index}`);
    }
    const bytes = new TextEncoder().encode(rows.join('\n'));
    const uploaded = await upload(ctx, {
      body: bytes,
      filename: 'bench.csv',
      delimiter: 'auto',
      has_header: true
    });

    const before = process.memoryUsage();
    let peakHeap = before.heapUsed;
    const sampler = setInterval(() => {
      peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
    }, 5);
    const started = performance.now();
    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run(ctx, uploaded.id, options);
    } finally {
      clearInterval(sampler);
    }
    const elapsedMs = performance.now() - started;
    const after = process.memoryUsage();
    peakHeap = Math.max(peakHeap, after.heapUsed);

    console.info(
      `[DIMS_BENCH] 50k import run: ${elapsedMs.toFixed(0)}ms ` +
        `heap_before=${mb(before.heapUsed)} heap_after=${mb(after.heapUsed)} ` +
        `heap_peak_approx=${mb(peakHeap)} heap_delta=${mb(after.heapUsed - before.heapUsed)} ` +
        `rss_delta=${mb(after.rss - before.rss)}`
    );

    expect(result.summary).toEqual({
      notes_added: IMPORT_MAX_ROWS,
      cards_created: IMPORT_MAX_ROWS,
      skipped: 0,
      errors: 0
    });
    expect(result.error_count).toBe(0);
  }, 600_000);
});
