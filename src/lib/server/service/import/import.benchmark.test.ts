import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_ROWS } from '../../../shared/limits.js';
import type { ImportOptions } from '../../../shared/schema/import.js';
import type { ServiceContext } from '../context.js';
import { create as createDeck } from '../decks/index.js';
import { createTestDatabase } from '../../db/testing.js';
import { run, upload, type ImportContext } from './index.js';

const BENCH = process.env.DIMS_BENCH === '1';
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const SIZES = [5_000, 10_000, 20_000, 40_000, 50_000];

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

interface Measurement {
  size: number;
  elapsedMs: number;
  heapBefore: number;
  heapAfter: number;
  heapPeak: number;
  rssDelta: number;
}

async function measureRun(size: number): Promise<Measurement> {
  const current = createTestDatabase(NOW - 100_000);
  try {
    const base: ServiceContext = {
      db: current.db,
      now: NOW,
      actor: 'ui',
      deviceId: 'device-a'
    };
    const ctx: ImportContext = { ...base, dataDir: join(current.dir, 'data') };
    createDeck(ctx, { id: 'bench-deck', name: 'Benchmark deck' });

    const rows = ['front,back'];
    for (let index = 0; index < size; index += 1) {
      rows.push(`front ${index},back ${index}`);
    }
    const uploaded = await upload(ctx, {
      body: new TextEncoder().encode(rows.join('\n')),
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

    expect(result.summary).toEqual({
      notes_added: size,
      cards_created: size,
      skipped: 0,
      errors: 0
    });
    expect(result.error_count).toBe(0);

    return {
      size,
      elapsedMs,
      heapBefore: before.heapUsed,
      heapAfter: after.heapUsed,
      heapPeak: peakHeap,
      rssDelta: after.rss - before.rss
    };
  } finally {
    current.cleanup();
  }
}

function logMeasurement(label: string, m: Measurement): void {
  console.info(
    `[DIMS_BENCH] ${label} import run ${m.size} rows: ${m.elapsedMs.toFixed(0)}ms ` +
      `heap_before=${mb(m.heapBefore)} heap_after=${mb(m.heapAfter)} ` +
      `heap_peak_approx=${mb(m.heapPeak)} heap_delta=${mb(m.heapAfter - m.heapBefore)} ` +
      `rss_delta=${mb(m.rssDelta)}`
  );
}

/**
 * 5k~50k-row import benchmarks only (DIMS_BENCH=1). No tight time assertion is
 * made except the 30s target for 50k, plus a 10k vs 20k scaling-ratio assertion
 * to catch a return to super-linear behavior.
 */
describe.skipIf(!BENCH)('import run benchmark', () => {
  it('logs run time and approximate peak heap from 5k to 50k rows', async () => {
    const bySize = new Map<number, Measurement>();
    for (const size of SIZES) {
      const measured = await measureRun(size);
      bySize.set(size, measured);
      logMeasurement('scaling', measured);
    }
    expect(bySize.get(IMPORT_MAX_ROWS)?.elapsedMs).toBeLessThanOrEqual(30_000);
  }, 600_000);

  it('keeps 10k -> 20k run scaling near linear', async () => {
    const small = await measureRun(10_000);
    const large = await measureRun(20_000);
    logMeasurement('linearity', small);
    logMeasurement('linearity', large);
    const ratio = large.elapsedMs / Math.max(small.elapsedMs, 1);
    console.info(`[DIMS_BENCH] import scaling 20k/10k ratio=${ratio.toFixed(2)}`);
    expect(ratio).toBeLessThanOrEqual(3);
  }, 600_000);
});
