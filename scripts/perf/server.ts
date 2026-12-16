/**
 * Server-side performance measurements on the 50k-card dataset (docs/A 8절).
 *
 * Usage: npx tsx scripts/perf/server.ts
 * Env: PERF_RUNS (default 3 measured runs + 1 warmup), PERF_NOW (anchor ms),
 *      PERF_RESULT_PATH (optional JSON output file).
 *
 * Always creates and removes its own temp DATA_DIR. Never touches /data.
 * HTTP items (pull/push/export) use the built app (`npm run build`); when
 * `build/index.js` is absent they fall back to direct service calls.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import Database from 'better-sqlite3';
import { and, eq, gte, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { openDatabase } from '../../src/lib/server/db/client.js';
import { seedTestSession } from '../../src/lib/server/auth/testing.js';
import { migrateWithBackup } from '../../src/lib/server/db/migrate.js';
import { runBackupJob } from '../../src/lib/server/jobs/backup.js';
import { runPurgeJob } from '../../src/lib/server/jobs/purge.js';
import {
  buildNoteListItems,
  filterNoteItems,
  EMPTY_FILTERS
} from '../../src/lib/ui/notes/model.js';
import { searchNotes } from '../../src/lib/server/service/search/index.js';
import { listWithCounts } from '../../src/lib/server/service/decks/index.js';
import { getQueue, getStats } from '../../src/lib/server/service/study/index.js';
import { buildQueue } from '../../src/lib/core/queue/build.js';
import { dayStart, nextDayStart } from '../../src/lib/core/time/day.js';
import {
  card as cardTable,
  deck as deckTable,
  note as noteTable,
  reviewLog as reviewLogTable,
  reviewUndo as reviewUndoTable,
  settings as settingsTable
} from '../../src/lib/server/db/schema.js';
import {
  toStudyCard,
  toStudyDeck,
  toStudyNote,
  toStudySettings
} from '../../src/lib/server/service/study/mappers.js';
import { SYNC_PROTOCOL } from '../../src/lib/shared/limits.js';
import {
  DATASET,
  createPerfTempDir,
  removePerfTempDir,
  seedDataset,
  type SeedResult
} from './dataset.js';

interface Metric {
  name: string;
  targetMs?: number;
  unit: 'ms';
  warmupMs: number | null;
  runsMs: number[];
  medianMs: number;
  maxMs: number;
  meta?: Record<string, unknown>;
}

const RUNS = Math.max(1, Number(process.env.PERF_RUNS ?? 3));
const ANCHOR = process.env.PERF_NOW ? Number(process.env.PERF_NOW) : Date.now();
const ROOT = createPerfTempDir('dims-perf-server-');
const MIGRATIONS = resolve(process.cwd(), 'drizzle');
const HAS_BUILD = existsSync(resolve(process.cwd(), 'build', 'index.js'));

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function metric(
  name: string,
  warmupMs: number | null,
  runsMs: number[],
  options: { targetMs?: number; meta?: Record<string, unknown> } = {}
): Metric {
  return {
    name,
    ...(options.targetMs === undefined ? {} : { targetMs: options.targetMs }),
    unit: 'ms',
    warmupMs,
    runsMs,
    medianMs: median(runsMs),
    maxMs: Math.max(...runsMs),
    ...(options.meta ? { meta: options.meta } : {})
  };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const start = performance.now();
  const value = await fn();
  return { ms: performance.now() - start, value };
}

function timedSync<T>(fn: () => T): { ms: number; value: T } {
  const start = performance.now();
  const value = fn();
  return { ms: performance.now() - start, value };
}

function copyDataset(sourceDir: string, targetDir: string): void {
  cpSync(sourceDir, targetDir, { recursive: true });
}

function rssMb(): number {
  return process.memoryUsage().rss / (1024 * 1024);
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    import('node:net').then(({ createServer }) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        server.close(() => resolvePort(port));
      });
    }, reject);
  });
}

interface ChildMonitor {
  stop(): Promise<{ peakRssMb: number; cpuSeconds: number }>;
}

function parseCpuTime(raw: string): number {
  // ps time format: [[dd-]hh:]mm:ss[.cc]
  const text = raw.trim();
  const [dayPart, rest] = text.includes('-') ? text.split('-', 2) : ['0', text];
  const parts = eachPart(rest!);
  let seconds = parts.reduce((total, part) => total * 60 + part, 0);
  seconds += Number(dayPart) * 86_400;
  return seconds;
}

function eachPart(rest: string): number[] {
  const [clock, fraction] = rest.split('.');
  const parts = (clock ?? '0').split(':').map(Number);
  if (fraction !== undefined) {
    // ps cputime may use mm:ss.cc; fold the fraction into the last unit.
    const index = parts.length - 1;
    parts[index] = parts[index]! + Number(`0.${fraction}`);
  }
  return parts;
}

function psSample(pid: number): Promise<{ rssKb: number; cpuSeconds: number } | null> {
  return new Promise((resolveSample) => {
    execFile('ps', ['-o', 'rss=', '-o', 'time=', '-p', String(pid)], (error, stdout) => {
      if (error) {
        resolveSample(null);
        return;
      }
      const match = /^\s*(\d+)\s+([\d:.-]+)\s*$/.exec(stdout);
      if (!match) {
        resolveSample(null);
        return;
      }
      resolveSample({ rssKb: Number(match[1]), cpuSeconds: parseCpuTime(match[2]!) });
    });
  });
}

async function startMonitor(pid: number): Promise<ChildMonitor> {
  let peakRssKb = 0;
  let lastCpu = 0;
  const first = await psSample(pid);
  if (first) {
    peakRssKb = first.rssKb;
    lastCpu = first.cpuSeconds;
  }
  const timer = setInterval(() => {
    void psSample(pid).then((sample) => {
      if (!sample) return;
      peakRssKb = Math.max(peakRssKb, sample.rssKb);
      lastCpu = Math.max(lastCpu, sample.cpuSeconds);
    });
  }, 20);
  return {
    async stop() {
      clearInterval(timer);
      const final = await psSample(pid);
      if (final) {
        peakRssKb = Math.max(peakRssKb, final.rssKb);
        lastCpu = Math.max(lastCpu, final.cpuSeconds);
      }
      return {
        peakRssMb: peakRssKb / 1024,
        cpuSeconds: final && first ? Math.max(0, final.cpuSeconds - first.cpuSeconds) : lastCpu
      };
    }
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function waitForHealth(baseUrl: string, childPid: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await sleep(150);
  }
  throw new Error(`server did not become healthy (pid ${childPid})`);
}

interface HttpSession {
  token: string;
  deviceId: string;
}

function seedSessions(dbPath: string, count: number): Promise<HttpSession[]> {
  const sessions: HttpSession[] = [];
  const { db, sqlite } = openDatabase(dbPath);
  return (async () => {
    for (let index = 0; index < count; index += 1) {
      const deviceId = randomUUID();
      const seeded = await seedTestSession(db, {
        deviceId,
        token: `dims-perf-session-${randomUUID()}`,
        now: Date.now(),
        name: `Perf device ${index}`
      });
      sessions.push({ token: seeded.token, deviceId });
    }
    sqlite.close();
    return sessions;
  })();
}

async function consumeResponseBytes(response: Response): Promise<number> {
  if (!response.body) return 0;
  const reader = response.body.getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
  }
  return bytes;
}

async function runHttpMeasurements(seedDir: string): Promise<Metric[]> {
  const metrics: Metric[] = [];
  const httpDir = join(ROOT, 'http');
  copyDataset(seedDir, httpDir);
  const dbPath = join(httpDir, 'srs.db');

  // Suppress the startup catch-up backup so it cannot overlap measurements.
  mkdirSync(join(httpDir, 'backups'), { recursive: true });
  writeFileSync(join(httpDir, 'backups', 'srs-19990101.db'), 'perf placeholder');

  // Sessions: first-pull (1 warmup + RUNS), push device, incremental device, export.
  const sessions = await seedSessions(dbPath, RUNS + 4);
  const firstPullSessions = sessions.slice(0, RUNS + 1);
  const pushSession = sessions[RUNS + 1]!;
  const incrementalSession = sessions[RUNS + 2]!;
  const exportSession = sessions[RUNS + 3]!;

  const candidateCards = new Database(dbPath, { readonly: true })
    .prepare(
      `SELECT * FROM card WHERE deleted_at IS NULL AND suspended = 0 AND state = 2
           AND due_at < ? ORDER BY id LIMIT ?`
    )
    .all(ANCHOR + 86_400_000, (RUNS + 1) * 100) as Array<Record<string, unknown>>;
  const pushStateDb = new Database(dbPath, { readonly: true });

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      ORIGIN: baseUrl,
      DATA_DIR: httpDir,
      ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH ?? 'perf-unused-hash'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  try {
    await waitForHealth(baseUrl, child.pid!);

    const pullHeaders = (token: string) => ({ cookie: `dims_session=${token}` });
    async function pullAll(session: HttpSession): Promise<{
      ms: number;
      pages: number;
      bytes: number;
      rows: number;
    }> {
      const start = performance.now();
      let since = 0;
      let pages = 0;
      let bytes = 0;
      let rows = 0;
      for (;;) {
        const res = await fetch(
          `${baseUrl}/api/v1/sync/pull?protocol=${SYNC_PROTOCOL}&since=${since}&counts=1`,
          { headers: pullHeaders(session.token) }
        );
        if (!res.ok) throw new Error(`pull failed: ${res.status} ${await res.text()}`);
        const text = await res.text();
        bytes += Buffer.byteLength(text);
        const body = JSON.parse(text) as {
          next_since: number;
          has_more: boolean;
          rows: Record<string, unknown[]>;
        };
        pages += 1;
        rows += Object.values(body.rows).reduce((total, list) => total + list.length, 0);
        since = body.next_since;
        if (!body.has_more) break;
      }
      return { ms: performance.now() - start, pages, bytes, rows };
    }

    let warmupMs: number | null = null;
    const runMs: number[] = [];
    let pullPages = 0;
    let pullBytes = 0;
    let pullRows = 0;
    let pullPeakRss = 0;
    let pullCpuSeconds = 0;
    for (let index = 0; index < RUNS + 1; index += 1) {
      const monitor = await startMonitor(child.pid!);
      const result = await pullAll(firstPullSessions[index]!);
      const usage = await monitor.stop();
      pullPages = result.pages;
      pullBytes = result.bytes;
      pullRows = result.rows;
      pullPeakRss = Math.max(pullPeakRss, usage.peakRssMb);
      pullCpuSeconds = Math.max(pullCpuSeconds, usage.cpuSeconds);
      if (index === 0) warmupMs = result.ms;
      else runMs.push(result.ms);
    }
    metrics.push(
      metric('first_pull_full_copy', warmupMs, runMs, {
        meta: {
          pages: pullPages,
          bytes: pullBytes,
          rows: pullRows,
          peakRssMb: Number(pullPeakRss.toFixed(1)),
          cpuSecondsMax: Number(pullCpuSeconds.toFixed(3)),
          transport: 'HTTP GET /api/v1/sync/pull'
        }
      })
    );

    // Push 100 review ops + incremental pull after each batch.
    let deviceSeq = 0;
    const pushWarmup: Array<number | null> = [];
    const pushRunMs: number[] = [];
    const incWarmup: Array<number | null> = [];
    const incRunMs: number[] = [];
    let pushBytes = 0;
    let incBytes = 0;
    let incPages = 0;
    let incRowsMax = 0;
    let pushPeakRss = 0;
    let incPeakRss = 0;
    for (let index = 0; index < RUNS + 1; index += 1) {
      const cards = candidateCards.slice(index * 100, index * 100 + 100);
      const baseTime = Date.now() + index * 60_000;
      const ops = cards.map((row, offset) => {
        deviceSeq += 1;
        const reviewTime = baseTime + offset;
        return {
          device_seq: deviceSeq,
          kind: 'review',
          entity: 'card',
          entity_id: String(row.id),
          client_time: reviewTime,
          payload: {
            card_id: String(row.id),
            rating: 3,
            review_time: reviewTime,
            duration_ms: 1000,
            state_before: row.state,
            due_before: row.due_at,
            last_review_before: row.last_review_at ?? null,
            stability_before: row.stability ?? null,
            stability_fast_before: row.stability_fast ?? null,
            difficulty_before: row.difficulty ?? null,
            step_before: row.step,
            reps_before: row.reps,
            lapses_before: row.lapses,
            buried_card_ids: []
          }
        };
      });
      const sinceBefore = (
        pushStateDb
          .prepare('SELECT last_seq FROM server_sync_state WHERE id = ?')
          .get('singleton') as {
          last_seq: number;
        }
      ).last_seq;
      const monitorPush = await startMonitor(child.pid!);
      const pushStart = performance.now();
      const pushRes = await fetch(`${baseUrl}/api/v1/sync/push`, {
        method: 'POST',
        headers: {
          ...pullHeaders(pushSession.token),
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          protocol: SYNC_PROTOCOL,
          device_id: pushSession.deviceId,
          ack_seq: 0,
          ops
        })
      });
      if (!pushRes.ok) throw new Error(`push failed: ${pushRes.status} ${await pushRes.text()}`);
      const pushText = await pushRes.text();
      const pushMs = performance.now() - pushStart;
      pushBytes = Buffer.byteLength(pushText);
      const pushUsage = await monitorPush.stop();
      pushPeakRss = Math.max(pushPeakRss, pushUsage.peakRssMb);
      const pushBody = JSON.parse(pushText) as { results: Array<{ status: string }> };
      if (pushBody.results.some((item) => item.status !== 'applied')) {
        throw new Error(
          `unexpected push statuses: ${JSON.stringify(pushBody.results.slice(0, 3))}`
        );
      }
      if (index === 0) pushWarmup.push(pushMs);
      else pushRunMs.push(pushMs);

      const monitorInc = await startMonitor(child.pid!);
      const incStart = performance.now();
      let since = sinceBefore;
      let pages = 0;
      let bytes = 0;
      let rows = 0;
      for (;;) {
        const res = await fetch(
          `${baseUrl}/api/v1/sync/pull?protocol=${SYNC_PROTOCOL}&since=${since}`,
          { headers: pullHeaders(incrementalSession.token) }
        );
        if (!res.ok) throw new Error(`incremental pull failed: ${res.status}`);
        const text = await res.text();
        bytes += Buffer.byteLength(text);
        const body = JSON.parse(text) as {
          next_since: number;
          has_more: boolean;
          rows: Record<string, unknown[]>;
        };
        pages += 1;
        rows += Object.values(body.rows).reduce((total, list) => total + list.length, 0);
        since = body.next_since;
        if (!body.has_more) break;
      }
      const incMs = performance.now() - incStart;
      const incUsage = await monitorInc.stop();
      incPeakRss = Math.max(incPeakRss, incUsage.peakRssMb);
      incBytes = bytes;
      incPages = pages;
      incRowsMax = Math.max(incRowsMax, rows);
      if (index === 0) incWarmup.push(incMs);
      else incRunMs.push(incMs);
    }
    metrics.push(
      metric('push_100_ops', pushWarmup[0] ?? null, pushRunMs, {
        meta: {
          ops: 100,
          bytes: pushBytes,
          peakRssMb: Number(pushPeakRss.toFixed(1)),
          transport: 'HTTP POST /api/v1/sync/push'
        }
      })
    );
    metrics.push(
      metric('incremental_pull_after_100_ops', incWarmup[0] ?? null, incRunMs, {
        meta: {
          pages: incPages,
          bytes: incBytes,
          rows: incRowsMax,
          peakRssMb: Number(incPeakRss.toFixed(1)),
          transport: 'HTTP GET /api/v1/sync/pull'
        }
      })
    );

    // Export over HTTP, consuming the streamed body.
    let exportWarmup: number | null = null;
    const exportRuns: number[] = [];
    let exportBytes = 0;
    let exportPeakRss = 0;
    let exportCpu = 0;
    for (let index = 0; index < RUNS + 1; index += 1) {
      const monitor = await startMonitor(child.pid!);
      const start = performance.now();
      const res = await fetch(`${baseUrl}/api/v1/export`, {
        headers: pullHeaders(exportSession.token)
      });
      if (!res.ok) throw new Error(`export failed: ${res.status}`);
      exportBytes = await consumeResponseBytes(res);
      const ms = performance.now() - start;
      const usage = await monitor.stop();
      exportPeakRss = Math.max(exportPeakRss, usage.peakRssMb);
      exportCpu = Math.max(exportCpu, usage.cpuSeconds);
      if (index === 0) exportWarmup = ms;
      else exportRuns.push(ms);
    }
    metrics.push(
      metric('export_full', exportWarmup, exportRuns, {
        meta: {
          bytes: exportBytes,
          peakRssMb: Number(exportPeakRss.toFixed(1)),
          cpuSecondsMax: Number(exportCpu.toFixed(3)),
          transport: 'HTTP GET /api/v1/export'
        }
      })
    );
  } finally {
    pushStateDb.close();
    child.kill('SIGTERM');
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolveExit) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolveExit();
        }, 5_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolveExit();
        });
      });
    }
    if (stderr.trim().length > 0 && process.env.PERF_DEBUG) {
      process.stderr.write(`[server stderr]\n${stderr}\n`);
    }
    removePerfTempDir(httpDir);
  }
  return metrics;
}

function measureGroupQueueParts(
  db: Parameters<typeof getQueue>[0]['db'],
  now: number,
  groupName: string
): { sqlMs: number; mapMs: number; coreMs: number } {
  const settingsRow = db.select().from(settingsTable).get()!;
  const studySettings = toStudySettings(settingsRow);
  const start = dayStart(now, studySettings.timezone, studySettings.dayStartHour);
  const end = nextDayStart(now, studySettings.timezone, studySettings.dayStartHour);
  const t0 = performance.now();
  const logsToday = db
    .select({
      id: reviewLogTable.id,
      cardId: reviewLogTable.cardId,
      kind: reviewLogTable.kind,
      stateBefore: reviewLogTable.stateBefore
    })
    .from(reviewLogTable)
    .where(and(gte(reviewLogTable.reviewTime, start), lt(reviewLogTable.reviewTime, end)))
    .all();
  const undone = new Set(
    db
      .select({ id: reviewLogTable.id })
      .from(reviewUndoTable)
      .innerJoin(reviewLogTable, eq(reviewUndoTable.reviewId, reviewLogTable.id))
      .where(and(gte(reviewLogTable.reviewTime, start), lt(reviewLogTable.reviewTime, end)))
      .all()
      .map((row) => row.id)
  );
  const targetDecks = db
    .select()
    .from(deckTable)
    .where(and(eq(deckTable.groupName, groupName), isNull(deckTable.deletedAt)))
    .all();
  const deckIds = targetDecks.map((row) => row.id);
  const joined = db
    .select({ card: cardTable, note: noteTable })
    .from(cardTable)
    .innerJoin(noteTable, eq(cardTable.noteId, noteTable.id))
    .where(
      and(
        inArray(cardTable.deckId, deckIds),
        eq(cardTable.suspended, false),
        isNull(cardTable.deletedAt),
        isNull(noteTable.deletedAt),
        eq(noteTable.status, 'active'),
        or(isNull(cardTable.buriedUntil), lte(cardTable.buriedUntil, now))
      )
    )
    .all();
  const t1 = performance.now();
  const notes = new Map(joined.map((row) => [row.note.id, toStudyNote(row.note)]));
  const mappedCards = joined.map((row) => toStudyCard(row.card));
  const mappedDecks = targetDecks.map(toStudyDeck);
  const t2 = performance.now();
  buildQueue({
    cards: mappedCards,
    notes: [...notes.values()],
    decks: mappedDecks,
    settings: studySettings,
    logsToday: logsToday.filter((log) => !undone.has(log.id)),
    now,
    seed: now,
    target: { groupName }
  });
  const t3 = performance.now();
  return { sqlMs: t1 - t0, mapMs: t2 - t1, coreMs: t3 - t2 };
}

async function runServiceMeasurements(seedDir: string): Promise<Metric[]> {
  const metrics: Metric[] = [];
  const serviceDir = join(ROOT, 'service');
  copyDataset(seedDir, serviceDir);
  const opened = openDatabase(join(serviceDir, 'srs.db'));
  const { db, sqlite } = opened;
  try {
    const ctx = { db, now: ANCHOR, actor: 'ui' as const };
    const studyCtx = { db, now: ANCHOR, deviceId: '', deviceSeq: 0 };

    // Queue: single deck, group, and every deck + group (whole home scope).
    const deckDeckIds = (
      sqlite.prepare('SELECT id FROM deck ORDER BY id').all() as Array<{ id: string }>
    ).map((row) => row.id);
    const groupNames = [...DATASET.groups];
    getQueue(studyCtx, { deckId: deckDeckIds[0]! });
    const deckMaxWarmup = timedSync(() => {
      for (const id of deckDeckIds) getQueue(studyCtx, { deckId: id });
    }).ms;

    const singleDeckWarmup = timedSync(() => getQueue(studyCtx, { deckId: deckDeckIds[0]! })).ms;
    const singleDeckRuns: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      const { ms } = timedSync(() => getQueue(studyCtx, { deckId: deckDeckIds[0]! }));
      singleDeckRuns.push(ms);
    }
    metrics.push(
      metric('queue_single_deck', singleDeckWarmup, singleDeckRuns, {
        targetMs: 200,
        meta: { decks: 1, cards: 2500, engine: 'service getQueue (direct)' }
      })
    );

    const groupWarmup = timedSync(() => getQueue(studyCtx, { groupName: DATASET.groups[0]! })).ms;
    const groupRuns: number[] = [];
    const groupParts: Array<{ sqlMs: number; mapMs: number; coreMs: number }> = [];
    for (let index = 0; index < RUNS; index += 1) {
      const { ms } = timedSync(() => getQueue(studyCtx, { groupName: DATASET.groups[0]! }));
      groupRuns.push(ms);
      groupParts.push(measureGroupQueueParts(db, ANCHOR, DATASET.groups[0]!));
    }
    const partMedian = (key: 'sqlMs' | 'mapMs' | 'coreMs') =>
      Number(median(groupParts.map((part) => part[key])).toFixed(2));
    metrics.push(
      metric('queue_group', groupWarmup, groupRuns, {
        targetMs: 200,
        meta: {
          group: DATASET.groups[0],
          cards: 15_000,
          engine: 'service getQueue (direct)',
          breakdownMedianMs: {
            sqlAndQuery: partMedian('sqlMs'),
            rowMapping: partMedian('mapMs'),
            coreBuildQueue: partMedian('coreMs')
          }
        }
      })
    );

    const allDeckRuns: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      const { ms } = timedSync(() => {
        for (const id of deckDeckIds) getQueue(studyCtx, { deckId: id });
        for (const name of groupNames) getQueue(studyCtx, { groupName: name });
      });
      allDeckRuns.push(ms);
    }
    metrics.push(
      metric('queue_all_decks_and_groups', deckMaxWarmup, allDeckRuns, {
        targetMs: 200,
        meta: {
          decks: deckDeckIds.length,
          groups: groupNames.length,
          note: 'sequential per-target getQueue calls (not a production path; home uses client batch buildQueues)'
        }
      })
    );

    const statsWarmup = timedSync(() => getStats(ctx)).ms;
    const statsRuns: number[] = [];
    const statsWarm = getStats(ctx);
    for (let index = 0; index < RUNS; index += 1) {
      statsRuns.push(timedSync(() => getStats(ctx)).ms);
    }
    metrics.push(
      metric('mcp_get_stats', statsWarmup, statsRuns, {
        targetMs: 300,
        meta: {
          decks: statsWarm.decks.length,
          groups: statsWarm.groups.length,
          engine: 'service getStats (MCP get_stats)'
        }
      })
    );

    const listDecksWarmup = timedSync(() => listWithCounts(ctx, { limit: 20 })).ms;
    const listDecksRuns: number[] = [];
    const listDecksWarm = listWithCounts(ctx, { limit: 20 });
    for (let index = 0; index < RUNS; index += 1) {
      listDecksRuns.push(timedSync(() => listWithCounts(ctx, { limit: 20 })).ms);
    }
    metrics.push(
      metric('mcp_list_decks', listDecksWarmup, listDecksRuns, {
        meta: {
          decks: listDecksWarm.decks.length,
          groups: listDecksWarm.groups.length,
          limit: 20,
          engine: 'service listWithCounts (MCP list_decks)'
        }
      })
    );

    function measureSearch(
      name: string,
      input: Parameters<typeof searchNotes>[1],
      meta: Record<string, unknown>
    ): void {
      const warmup = timedSync(() => searchNotes(ctx, input)).ms;
      const runs: number[] = [];
      let count = 0;
      for (let index = 0; index < RUNS; index += 1) {
        const result = timedSync(() => searchNotes(ctx, input));
        runs.push(result.ms);
        count = result.value.notes.length;
      }
      metrics.push(metric(name, warmup, runs, { meta: { ...meta, resultCount: count } }));
    }

    measureSearch(
      'search_word',
      { query: DATASET.searchWord, limit: 100 },
      { query: DATASET.searchWord, filter: 'text' }
    );
    measureSearch(
      'search_tag_filter',
      { tag: DATASET.tagFilter, limit: 100 },
      { tag: DATASET.tagFilter, filter: 'tag' }
    );
    measureSearch(
      'search_status_filter',
      { status: DATASET.statusFilter, limit: 100 },
      { status: DATASET.statusFilter, filter: 'status' }
    );

    // Note list pagination: first page and a deep cursor page (limit 100).
    const pageWarm = timedSync(() => searchNotes(ctx, { limit: 100 }));
    const pageRuns: number[] = [];
    const pageTwoRuns: number[] = [];
    const deepRuns: number[] = [];
    let pageWarmTwo: { ms: number } | null = null;
    let deepWarmMs: number | null = null;
    for (let index = 0; index < RUNS + 1; index += 1) {
      const first = timedSync(() => searchNotes(ctx, { limit: 100 }));
      const second = timedSync(() =>
        searchNotes(ctx, {
          limit: 100,
          ...(first.value.next_cursor ? { cursor: first.value.next_cursor } : {})
        })
      );
      // Deep cursor: skip to near the middle of the deterministic note id order.
      const deepCursor = '01900000-0000-7000-8000-00000000ffff';
      const deep = timedSync(() => searchNotes(ctx, { limit: 100, cursor: deepCursor }));
      if (index === 0) {
        pageWarmTwo = second;
        deepWarmMs = deep.ms;
      } else {
        pageRuns.push(first.ms);
        pageTwoRuns.push(second.ms);
        deepRuns.push(deep.ms);
      }
    }
    metrics.push(
      metric('note_list_page_first', pageWarm.ms, pageRuns, {
        meta: { limit: 100, rows: pageWarm.value.notes.length, cursor: null }
      })
    );
    metrics.push(
      metric('note_list_page_second', pageWarmTwo?.ms ?? null, pageTwoRuns, {
        meta: { limit: 100 }
      })
    );
    metrics.push(
      metric('note_list_page_deep_cursor', deepWarmMs, deepRuns, {
        meta: { limit: 100, cursor: '01900000-0000-7000-8000-00000000ffff' }
      })
    );

    // Client note-list pure calculation (same model as P04, without IDB/DOM).
    const noteRowsForModel = (
      sqlite.prepare('SELECT * FROM note WHERE deleted_at IS NULL').all() as Array<
        Record<string, unknown>
      >
    ).map((row) => ({
      ...row,
      fields: JSON.parse(String(row.fields)) as Record<string, string>
    }));
    const cardRowsForModel = sqlite.prepare('SELECT * FROM card').all();
    const tagRowsForModel = sqlite.prepare('SELECT * FROM note_tag').all();
    const deckRowsForModel = sqlite.prepare('SELECT * FROM deck').all();
    const typeRowsForModel = sqlite.prepare('SELECT * FROM note_type').all();
    const settingsForModel = sqlite.prepare('SELECT * FROM settings').get();
    const modelInput = {
      notes: noteRowsForModel,
      cards: cardRowsForModel,
      tags: tagRowsForModel,
      decks: deckRowsForModel,
      types: typeRowsForModel,
      settings: settingsForModel
    } as unknown as Parameters<typeof buildNoteListItems>[0];
    const buildWarm = timedSync(() => buildNoteListItems(modelInput));
    const modelItems = buildWarm.value;
    const buildRuns: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      buildRuns.push(timedSync(() => buildNoteListItems(modelInput)).ms);
    }
    metrics.push(
      metric('client_note_model_build', buildWarm.ms, buildRuns, {
        meta: {
          notes: noteRowsForModel.length,
          rows: modelItems.length,
          engine: 'ui/notes/model buildNoteListItems (Node, DB rows already loaded)'
        }
      })
    );
    const filterInput = { ...EMPTY_FILTERS, search: DATASET.searchWord };
    const filterWarm = timedSync(() => filterNoteItems(modelItems, filterInput));
    const filterRuns: number[] = [];
    for (let index = 0; index < RUNS; index += 1) {
      filterRuns.push(timedSync(() => filterNoteItems(modelItems, filterInput)).ms);
    }
    metrics.push(
      metric('client_note_search_filter', filterWarm.ms, filterRuns, {
        meta: {
          query: DATASET.searchWord,
          matches: filterWarm.value.length,
          engine: 'ui/notes/model filterNoteItems (Node, items prebuilt)'
        }
      })
    );
  } finally {
    sqlite.close();
    removePerfTempDir(serviceDir);
  }
  return metrics;
}

async function runCopyJobMetrics(
  seedDir: string,
  name: string,
  job: (runDir: string) => Promise<{ ms: number; meta: Record<string, unknown> }>,
  targetMs?: number
): Promise<Metric> {
  let warmupMs: number | null = null;
  const runs: number[] = [];
  let meta: Record<string, unknown> = {};
  const rssBefore = rssMb();
  let peakRss = rssBefore;
  for (let index = 0; index < RUNS + 1; index += 1) {
    const runDir = join(ROOT, `${name}-${index}`);
    copyDataset(seedDir, runDir);
    try {
      const result = await job(runDir);
      peakRss = Math.max(peakRss, rssMb());
      meta = result.meta;
      if (index === 0) warmupMs = result.ms;
      else runs.push(result.ms);
    } finally {
      removePerfTempDir(runDir);
    }
  }
  return metric(name, warmupMs, runs, {
    ...(targetMs ? { targetMs } : {}),
    meta: { ...meta, peakRssDeltaMb: Number((peakRss - rssBefore).toFixed(1)) }
  });
}

async function runJobMeasurements(seedDir: string): Promise<Metric[]> {
  const metrics: Metric[] = [];

  metrics.push(
    await runCopyJobMetrics(seedDir, 'daily_backup', async (runDir) => {
      const opened = openDatabase(join(runDir, 'srs.db'));
      try {
        const result = await timed(() =>
          runBackupJob({ db: opened, dataDir: runDir, now: ANCHOR })
        );
        const backupPath = result.value.backup_path;
        return {
          ms: result.ms,
          meta: {
            status: result.value.status,
            sizeBytes: result.value.size_bytes,
            backupExists: existsSync(backupPath),
            purged: result.value.purged?.purged,
            engine: 'service runBackupJob (sqlite.backup + purge)'
          }
        };
      } finally {
        opened.sqlite.close();
      }
    })
  );

  metrics.push(
    await runCopyJobMetrics(seedDir, 'purge', async (runDir) => {
      const opened = openDatabase(join(runDir, 'srs.db'));
      try {
        const result = timedSync(() => runPurgeJob({ db: opened, dataDir: runDir, now: ANCHOR }));
        return {
          ms: result.ms,
          meta: {
            purged: result.value.purged,
            maxPurgedSeq: result.value.max_purged_seq,
            purgedThroughSeq: result.value.purged_through_seq,
            engine: 'service runPurgeJob (direct)'
          }
        };
      } finally {
        opened.sqlite.close();
      }
    })
  );

  // Fresh database migration (both migration files).
  let migrationWarmup: number | null = null;
  const migrationRuns: number[] = [];
  let migrationMeta: Record<string, unknown> = {};
  for (let index = 0; index < RUNS + 1; index += 1) {
    const runDir = join(ROOT, `migrate-${index}`);
    mkdirSync(runDir, { recursive: true });
    const opened = openDatabase(join(runDir, 'srs.db'));
    try {
      const result = await timed(() => migrateWithBackup(opened, MIGRATIONS, null, ANCHOR));
      migrationMeta = { pending: result.value.pending, backupPath: result.value.backupPath };
      if (index === 0) migrationWarmup = result.ms;
      else migrationRuns.push(result.ms);
    } finally {
      opened.sqlite.close();
      removePerfTempDir(runDir);
    }
  }
  metrics.push(
    metric('migration_fresh_db', migrationWarmup, migrationRuns, { meta: migrationMeta })
  );

  return metrics;
}

function debugLog(message: string): void {
  if (process.env.PERF_DEBUG)
    process.stderr.write(`[perf ${new Date().toISOString()}] ${message}\n`);
}

async function main(): Promise<void> {
  if (!HAS_BUILD) {
    throw new Error('build/index.js not found. Run `npm run build` first.');
  }
  const seedDir = join(ROOT, 'seed');
  const seedStart = performance.now();
  const seed: SeedResult = seedDataset({ dataDir: seedDir, anchor: ANCHOR });
  const seedMs = performance.now() - seedStart;
  const metrics: Metric[] = [];
  try {
    debugLog('seeded');
    metrics.push(...(await runServiceMeasurements(seedDir)));
    debugLog('service done');
    metrics.push(...(await runJobMeasurements(seedDir)));
    debugLog('jobs done');
    metrics.push(...(await runHttpMeasurements(seedDir)));
    debugLog('http done');

    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        cpu: cpus()[0]?.model ?? 'unknown',
        cpuCount: cpus().length,
        totalMemMb: Math.round(totalmem() / (1024 * 1024)),
        freeMemMbAtStart: Math.round(freemem() / (1024 * 1024)),
        cwd: process.cwd(),
        buildPresent: HAS_BUILD
      },
      dataset: {
        anchor: ANCHOR,
        anchorIso: new Date(ANCHOR).toISOString(),
        seedMs: Number(seedMs.toFixed(1)),
        dbSizeBytes: statSync(seed.dbPath).size,
        definition: DATASET
      },
      runs: RUNS,
      metrics
    };
    const resultPath = process.env.PERF_RESULT_PATH;
    if (resultPath) {
      writeFileSync(resultPath, JSON.stringify(report, null, 2));
    }
    for (const item of metrics) {
      console.log(
        `${item.name.padEnd(34)} median=${item.medianMs.toFixed(2)}ms max=${item.maxMs.toFixed(2)}ms warmup=${
          item.warmupMs === null ? '-' : item.warmupMs.toFixed(2) + 'ms'
        }${item.targetMs ? ` target=${item.targetMs}ms` : ''}`
      );
    }
    if (!resultPath) console.log(JSON.stringify(report, null, 2));
  } finally {
    removePerfTempDir(ROOT);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  removePerfTempDir(ROOT);
  process.exitCode = 1;
});
