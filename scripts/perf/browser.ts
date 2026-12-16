/**
 * Browser-side performance measurements with the built app + Playwright Chromium.
 *
 * Usage: npm run build && npx tsx scripts/perf/browser.ts
 * Env: PERF_RUNS (default 3 measured runs + 1 warmup), PERF_PORT (default 4201),
 *      PERF_NOW (seed anchor ms), PERF_RESULT_PATH (optional JSON output file),
 *      PERF_HEADLESS=0 to run headed.
 *
 * Always creates and removes its own temp DATA_DIR and only starts the server
 * it spawned on 127.0.0.1; never touches /data or an existing server.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { argon2id, hash } from 'argon2';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page
} from '@playwright/test';
import {
  DATASET,
  createPerfTempDir,
  removePerfTempDir,
  seedDataset,
  type SeedResult
} from './dataset.js';

declare global {
  interface Window {
    __perfMarks: Record<string, number>;
    __perfResetMarks: () => void;
  }
}

interface Metric {
  name: string;
  targetMs?: number;
  warmupMs: number | null;
  runsMs: number[];
  medianMs: number;
  maxMs: number;
  meta?: Record<string, unknown>;
}

const RUNS = Math.max(1, Number(process.env.PERF_RUNS ?? 3));
const PORT = Number(process.env.PERF_PORT ?? 4201);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ANCHOR = process.env.PERF_NOW ? Number(process.env.PERF_NOW) : Date.now();
const PASSWORD = 'dims-perf-password';
const ROOT = createPerfTempDir('dims-perf-browser-');
const DATA_DIR = join(ROOT, 'data');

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
    warmupMs,
    runsMs,
    medianMs: median(runsMs),
    maxMs: Math.max(...runsMs),
    ...(options.meta ? { meta: options.meta } : {})
  };
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function debugLog(message: string): void {
  if (process.env.PERF_DEBUG) {
    process.stderr.write(`[perf-browser ${new Date().toISOString()}] ${message}\n`);
  }
}

async function waitForHealth(): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/healthz`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await sleep(150);
  }
  throw new Error('app server did not become healthy');
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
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

/** Installs rAF-based paint-near display marks for full and SPA navigations. */
async function installPerfHooks(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.__perfMarks = {};
    window.__perfResetMarks = () => {
      window.__perfMarks = {};
    };
    setInterval(() => {
      const marks = window.__perfMarks;
      if (
        marks.homeSummary === undefined &&
        document.querySelectorAll('tr.deck-row').length >= 20
      ) {
        marks.homeSummary = performance.now();
      }
      if (
        marks.studyCard === undefined &&
        document.querySelector('.card-area .card-host') &&
        document.querySelector('.remaining-row')
      ) {
        marks.studyCard = performance.now();
      }
      if (marks.noteList === undefined && document.querySelector('.notes-screen p.count')) {
        marks.noteList = performance.now();
      }
    }, 4);
  });
}

async function settleFrames(page: Page, frames = 2): Promise<void> {
  for (let index = 0; index < frames; index += 1) {
    await page.evaluate(
      () =>
        new Promise<void>((resolveFrames) => {
          requestAnimationFrame(() => resolveFrames());
        })
    );
  }
}

async function measureNavigation(page: Page, url: string, markName: string): Promise<number> {
  await page.goto(url);
  await page.waitForFunction((name) => window.__perfMarks?.[name] !== undefined, markName, {
    timeout: 180_000,
    polling: 10
  });
  const mark = await page.evaluate((name) => window.__perfMarks[name]!, markName);
  await settleFrames(page, 2);
  return mark;
}

async function measureSpaTrigger(page: Page, selector: string, markName: string): Promise<number> {
  return page.evaluate(
    async ({ clickSelector, mark }) => {
      window.__perfMarks = {};
      const element = document.querySelector(clickSelector) as HTMLElement | null;
      if (!element) throw new Error(`trigger not found: ${clickSelector}`);
      const t0 = performance.now();
      element.click();
      for (;;) {
        if (window.__perfMarks[mark] !== undefined) break;
        await new Promise<void>((resolveWait) => setTimeout(resolveWait, 4));
      }
      await new Promise<void>((resolveFrames) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrames()));
      });
      return window.__perfMarks[mark]! - t0;
    },
    { clickSelector: selector, mark: markName }
  );
}

async function measureRateNextCard(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const area = document.querySelector('.card-area') as HTMLElement | null;
    const before = area?.textContent ?? '';
    const button = document.querySelector('.rating-3') as HTMLButtonElement | null;
    if (!button || button.disabled) throw new Error('rating button not ready');
    const t0 = performance.now();
    const done = new Promise<number>((resolveDone, reject) => {
      const timeout = setTimeout(() => {
        const snap = {
          reveal: Boolean(document.querySelector('.reveal-button')),
          rating: Boolean(document.querySelector('.rating-3')),
          ratingDisabled: (document.querySelector('.rating-3') as HTMLButtonElement | null)
            ?.disabled,
          before: before.slice(0, 120),
          now: (document.querySelector('.card-area')?.textContent ?? '').slice(0, 120),
          url: location.href,
          toast: document.querySelector('.toast')?.textContent ?? ''
        };
        reject(new Error(`next card did not render within 15s ${JSON.stringify(snap)}`));
      }, 15_000);
      const observer = new MutationObserver((_records, obs) => {
        const reveal = document.querySelector('.reveal-button');
        const current = document.querySelector('.card-area');
        if (reveal && current && current.textContent !== before) {
          clearTimeout(timeout);
          obs.disconnect();
          requestAnimationFrame(() => resolveDone(performance.now() - t0));
        }
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true
      });
      setTimeout(() => {
        const reveal = document.querySelector('.reveal-button');
        const current = document.querySelector('.card-area');
        if (reveal && current && current.textContent !== before) {
          clearTimeout(timeout);
          observer.disconnect();
          requestAnimationFrame(() => resolveDone(performance.now() - t0));
        }
      }, 0);
    });
    button.click();
    return await done;
  });
}

async function revealAndWaitRatingReady(page: Page): Promise<void> {
  await page.locator('button.reveal-button').click();
  await page.waitForFunction(
    () => {
      const button = document.querySelector('.rating-3') as HTMLButtonElement | null;
      return Boolean(button && !button.disabled);
    },
    undefined,
    { timeout: 10_000, polling: 10 }
  );
}

async function measureNoteSearch(
  page: Page,
  query: string
): Promise<{ ms: number; countText: string; rows: number }> {
  return page.evaluate(async (searchText) => {
    const input = document.querySelector('.notes-screen input[type="search"]') as HTMLInputElement;
    const countEl = document.querySelector('.notes-screen p.count');
    const before = countEl?.textContent ?? '';
    const t0 = performance.now();
    input.value = searchText;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (;;) {
      const count = document.querySelector('.notes-screen p.count');
      if (count && count.textContent !== before) break;
      await new Promise<void>((resolveWait) => setTimeout(resolveWait, 4));
    }
    await new Promise<void>((resolveFrames) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolveFrames()));
    });
    return {
      ms: performance.now() - t0,
      countText: document.querySelector('.notes-screen p.count')?.textContent ?? '',
      rows: document.querySelectorAll('.notes-screen .table-wrap tbody tr[data-note-row]').length
    };
  }, query);
}

async function measureScrollToBottom(page: Page): Promise<{
  ms: number;
  height: number;
  rows: number;
}> {
  return page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('.notes-screen .table-wrap');
    const t0 = performance.now();
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    else window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise<void>((resolveFrames) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolveFrames()));
    });
    return {
      ms: performance.now() - t0,
      height: scroller ? scroller.scrollHeight : document.documentElement.scrollHeight,
      rows: document.querySelectorAll('.notes-screen .table-wrap tbody tr[data-note-row]').length
    };
  });
}

async function measureScrollJumps(page: Page): Promise<{ maxMs: number; jumpsMs: number[] }> {
  return page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('.notes-screen .table-wrap');
    if (!scroller) return { maxMs: 0, jumpsMs: [] };
    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const targets = [0.25, 0.5, 0.75, 1, 0.1, 0.9];
    const jumpsMs: number[] = [];
    let maxMs = 0;
    for (const fraction of targets) {
      const t0 = performance.now();
      scroller.scrollTop = max * fraction;
      await new Promise<void>((resolveFrames) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrames()));
      });
      const ms = performance.now() - t0;
      jumpsMs.push(ms);
      if (ms > maxMs) maxMs = ms;
    }
    return { maxMs, jumpsMs };
  });
}

async function openAndLogin(context: BrowserContext): Promise<{
  page: Page;
  totalMs: number;
  loginToNavMs: number;
  navToHomeMs: number;
  pullPages: number;
  pullBytes: number;
  heapUsedMb: number | null;
  heapTotalMb: number | null;
}> {
  const page = await context.newPage();
  let firstPullAt: number | null = null;
  let pullPages = 0;
  let pullBytes = 0;
  let navAt: number | null = null;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/sync/pull') {
      if (firstPullAt === null) firstPullAt = Date.now();
    }
  });
  page.on('requestfinished', async (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/sync/pull') {
      pullPages += 1;
      if (process.env.PERF_DEBUG && pullPages % 20 === 0) {
        process.stderr.write(`[perf-browser] pull pages finished: ${pullPages} at ${Date.now()}\n`);
      }
      const response = await request.response();
      const length = response?.headers()['content-length'];
      if (length && Number.isFinite(Number(length))) pullBytes += Number(length);
    }
  });
  page.on('framenavigated', (frame) => {
    if (frame !== page.mainFrame()) return;
    const url = new URL(frame.url());
    if (url.pathname === '/' && navAt === null) navAt = Date.now();
  });

  await page.goto('/login');
  const passwordInput = page.getByLabel('비밀번호', { exact: true });
  await passwordInput.waitFor({ timeout: 20_000 });
  const t0 = Date.now();
  await passwordInput.fill(PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 240_000 });
  const navigatedAt = Date.now();
  debugLog(`login navigated to ${page.url()} at ${navigatedAt}`);
  if (navAt === null) navAt = navigatedAt;
  try {
    await page.waitForFunction(() => window.__perfMarks?.homeSummary !== undefined, undefined, {
      timeout: 60_000,
      polling: 10
    });
  } catch (error) {
    const snapshot = await page.evaluate(() => ({
      url: location.href,
      marks: window.__perfMarks,
      deckRows: document.querySelectorAll('tr.deck-row').length,
      text: document.body.innerText.slice(0, 500)
    }));
    throw new Error(`home summary did not appear (${JSON.stringify(snapshot)})`, {
      cause: error
    });
  }
  await settleFrames(page, 2);
  const doneAt = Date.now();
  const memory = await page.evaluate(() => {
    const perfMemory = (
      performance as unknown as {
        memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
      }
    ).memory;
    return perfMemory
      ? {
          usedMb: perfMemory.usedJSHeapSize / (1024 * 1024),
          totalMb: perfMemory.totalJSHeapSize / (1024 * 1024)
        }
      : null;
  });
  void pullBytes;
  void firstPullAt;
  return {
    page,
    totalMs: doneAt - t0,
    loginToNavMs: navAt - t0,
    navToHomeMs: doneAt - navAt,
    pullPages,
    pullBytes,
    heapUsedMb: memory ? round(memory.usedMb, 1) : null,
    heapTotalMb: memory ? round(memory.totalMb, 1) : null
  };
}

const CDP_METRIC_NAMES = [
  'TaskDuration',
  'ScriptDuration',
  'LayoutDuration',
  'RecalcStyleDuration'
] as const;

type CdpDiff = Record<(typeof CDP_METRIC_NAMES)[number], number>;

async function cdpMetrics(cdp: CDPSession): Promise<Record<string, number>> {
  const result = (await cdp.send('Performance.getMetrics')) as {
    metrics: Array<{ name: string; value: number }>;
  };
  const out: Record<string, number> = {};
  for (const item of result.metrics) out[item.name] = item.value;
  return out;
}

async function measureWithCdp<T>(
  cdp: CDPSession,
  action: () => Promise<T>
): Promise<{ result: T; diff: CdpDiff }> {
  const before = await cdpMetrics(cdp);
  const result = await action();
  const after = await cdpMetrics(cdp);
  const diff = {} as CdpDiff;
  for (const name of CDP_METRIC_NAMES) {
    diff[name] = round(((after[name] ?? 0) - (before[name] ?? 0)) * 1000, 2);
  }
  return { result, diff };
}

interface ProfileNode {
  id: number;
  callFrame: {
    functionName: string;
    url: string;
    lineNumber: number;
    columnNumber: number;
  };
}

function topProfileFunctions(profile: {
  nodes: ProfileNode[];
  samples?: number[];
  timeDeltas?: number[];
}): Array<{ fn: string; ms: number }> {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const totals = new Map<string, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  for (let index = 0; index < samples.length; index += 1) {
    const node = nodes.get(samples[index]!);
    if (!node) continue;
    const rawUrl = node.callFrame.url;
    const url = rawUrl ? (rawUrl.split('/').pop() ?? rawUrl) : '';
    const fn = node.callFrame.functionName || '(anonymous)';
    const key = `${fn} @ ${url}`;
    const us = deltas[index] ?? 0;
    totals.set(key, (totals.get(key) ?? 0) + us);
  }
  return [...totals.entries()]
    .map(([key, us]) => ({ fn: key, ms: round(us / 1000, 2) }))
    .sort((left, right) => right.ms - left.ms)
    .slice(0, 10);
}

async function profileWithCdp<T>(
  cdp: CDPSession,
  action: () => Promise<T>
): Promise<{ result: T; top: Array<{ fn: string; ms: number }> }> {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  await cdp.send('Profiler.start');
  const result = await action();
  const stopped = (await cdp.send('Profiler.stop')) as {
    profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] };
  };
  return { result, top: topProfileFunctions(stopped.profile) };
}

async function main(): Promise<void> {
  if (!existsSync(resolve(process.cwd(), 'build', 'index.js'))) {
    throw new Error('build/index.js not found. Run `npm run build` first.');
  }
  const seedStart = performance.now();
  const seed: SeedResult = seedDataset({ dataDir: DATA_DIR, anchor: ANCHOR });
  const seedMs = performance.now() - seedStart;

  // Prevent the startup catch-up backup from running during measurements.
  mkdirSync(join(DATA_DIR, 'backups'), { recursive: true });
  writeFileSync(join(DATA_DIR, 'backups', 'srs-19990101.db'), 'perf placeholder');

  const passwordHash = await hash(PASSWORD, {
    type: argon2id,
    memoryCost: 4096,
    timeCost: 2,
    parallelism: 1
  });
  const child = spawn(process.execPath, ['build/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      ORIGIN: BASE_URL,
      DATA_DIR,
      ADMIN_PASSWORD_HASH: passwordHash
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let childStderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    childStderr += chunk.toString();
  });

  let browser: Browser | null = null;
  try {
    await waitForHealth();
    debugLog('server healthy');
    browser = await chromium.launch({
      headless: process.env.PERF_HEADLESS !== '0',
      args: ['--enable-precise-memory-info']
    });
    const browserVersion = browser.version();
    const metrics: Metric[] = [];

    // --- Item 6: first login + first pull + home ---
    // Only one live browser context at a time during full pulls: old headless
    // throttles background pages, which skews or stalls multi-minute pulls.
    const loginWarmupContext = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1280, height: 800 }
    });
    await installPerfHooks(loginWarmupContext);
    const warm = await openAndLogin(loginWarmupContext);
    debugLog(`warmup login total=${warm.totalMs}ms pages=${warm.pullPages}`);
    await loginWarmupContext.close();

    const loginRuns: number[] = [];
    let loginPullPages = 0;
    let loginHeapUsed = 0;
    let warmContext: BrowserContext | null = null;
    let warmPage: Page | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        viewport: { width: 1280, height: 800 }
      });
      await installPerfHooks(context);
      try {
        const result = await openAndLogin(context);
        loginRuns.push(result.totalMs);
        loginPullPages = result.pullPages;
        loginHeapUsed = Math.max(loginHeapUsed, result.heapUsedMb ?? 0);
        if (index === RUNS - 1) {
          warmContext = context;
          warmPage = result.page;
        } else {
          await result.page.close();
          await context.close();
        }
      } catch (error) {
        await context.close();
        throw error;
      }
    }
    if (!warmContext || !warmPage) throw new Error('warm context was not kept');
    metrics.push(
      metric('login_first_pull_home', warm.totalMs, loginRuns, {
        meta: {
          firstPullPages: loginPullPages,
          firstPullBytesContentLength: warm.pullBytes,
          loginToNavigationMs: warm.loginToNavMs,
          navigationToHomeMs: warm.navToHomeMs,
          warmupHeapUsedMb: warm.heapUsedMb,
          maxMeasuredHeapUsedMb: round(loginHeapUsed, 1),
          note: 'click login → home deck rows painted; includes auth + full pull + IndexedDB apply + home queue'
        }
      })
    );

    // CDP session on the warm page for metrics/profiles.
    const cdp = await warmContext.newCDPSession(warmPage);
    await cdp.send('Performance.enable');

    // --- Item 7: home summary, study first card, rate -> next card ---
    const homeWarmup = await measureNavigation(warmPage, '/', 'homeSummary');
    const homeRuns: number[] = [];
    let homeDiff: CdpDiff | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      const measured = await measureWithCdp(cdp, () =>
        measureNavigation(warmPage, '/', 'homeSummary')
      );
      homeRuns.push(measured.result);
      if (index === 0) homeDiff = measured.diff;
    }
    metrics.push(
      metric('home_summary_display', homeWarmup, homeRuns, {
        targetMs: 200,
        meta: {
          decks: DATASET.decks,
          cards: DATASET.activeCards,
          cdpFirstRun: homeDiff,
          note: 'full page navigation to painted 20 deck rows (queue for every deck+group + 30d logs)'
        }
      })
    );

    const studyUrl = `/study/${seed.dueDeckId}`;
    const studyWarmup = await measureNavigation(warmPage, studyUrl, 'studyCard');
    const studyRuns: number[] = [];
    let studyDiff: CdpDiff | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      const measured = await measureWithCdp(cdp, () =>
        measureNavigation(warmPage, studyUrl, 'studyCard')
      );
      studyRuns.push(measured.result);
      if (index === 0) studyDiff = measured.diff;
    }
    metrics.push(
      metric('study_first_card', studyWarmup, studyRuns, {
        targetMs: 200,
        meta: { cdpFirstRun: studyDiff, note: 'full page navigation to first card painted' }
      })
    );

    // Rate -> next card: warmup rating then measured runs. Also rate guard wait.
    await revealAndWaitRatingReady(warmPage);
    const rateWarmup = await measureRateNextCard(warmPage);
    const rateRuns: number[] = [];
    let rateDiff: CdpDiff | null = null;
    let rateProfile: Array<{ fn: string; ms: number }> | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      await revealAndWaitRatingReady(warmPage);
      if (index === 0) {
        const profiled = await profileWithCdp(cdp, () => measureRateNextCard(warmPage));
        rateRuns.push(profiled.result);
        rateProfile = profiled.top;
      } else {
        const measured = await measureWithCdp(cdp, () => measureRateNextCard(warmPage));
        rateRuns.push(measured.result);
        if (index === 1) rateDiff = measured.diff;
      }
    }
    metrics.push(
      metric('study_rate_next_card', rateWarmup, rateRuns, {
        targetMs: 100,
        meta: {
          cdpSample: rateDiff,
          cpuProfileTop: rateProfile,
          note: 'click rating → next card front painted (local write + outbox + queue reload + render)'
        }
      })
    );

    // --- Item 8: note list initial, search input, scroll ---
    const notesPage = warmPage;
    async function measureNoteListCycle(warmup: boolean): Promise<{
      initialMs: number;
      initialDiff: CdpDiff | null;
      searchMs: number;
      searchMeta: Record<string, unknown>;
      scrollMs: number;
      scrollMeta: Record<string, unknown>;
    }> {
      const measured = await measureWithCdp(cdp, () =>
        measureNavigation(notesPage, '/notes', 'noteList')
      );
      const scroll = await measureScrollToBottom(notesPage);
      const search = await measureNoteSearch(notesPage, seed.searchWord);
      return {
        initialMs: measured.result,
        initialDiff: warmup ? null : measured.diff,
        searchMs: search.ms,
        searchMeta: { countText: search.countText, rows: search.rows },
        scrollMs: scroll.ms,
        scrollMeta: { height: scroll.height, rows: scroll.rows }
      };
    }
    const noteWarm = await measureNoteListCycle(true);
    debugLog(`notes warmup initial=${noteWarm.initialMs}ms search=${noteWarm.searchMs}ms`);
    const noteInitialRuns: number[] = [];
    const noteSearchRuns: number[] = [];
    const noteScrollRuns: number[] = [];
    const noteScrollJumpRuns: number[] = [];
    let noteScrollJumpMeta: Record<string, unknown> = {};
    let noteDiff: CdpDiff | null = null;
    let noteSearchMeta: Record<string, unknown> = {};
    let noteScrollMeta: Record<string, unknown> = {};
    let noteSearchProfile: Array<{ fn: string; ms: number }> | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      const measured = await measureWithCdp(cdp, () =>
        measureNavigation(warmPage, '/notes', 'noteList')
      );
      noteInitialRuns.push(measured.result);
      if (index === 0) noteDiff = measured.diff;
      const scroll = await measureScrollToBottom(warmPage);
      noteScrollRuns.push(scroll.ms);
      noteScrollMeta = { height: scroll.height, rows: scroll.rows };
      const jumps = await measureScrollJumps(warmPage);
      noteScrollJumpRuns.push(jumps.maxMs);
      noteScrollJumpMeta = {
        maxMs: round(jumps.maxMs),
        jumpsMs: jumps.jumpsMs.map((ms) => round(ms))
      };
      if (index === 0) {
        const profiled = await profileWithCdp(cdp, () =>
          measureNoteSearch(warmPage, seed.searchWord)
        );
        noteSearchRuns.push(profiled.result.ms);
        noteSearchMeta = { countText: profiled.result.countText, rows: profiled.result.rows };
        noteSearchProfile = profiled.top;
      } else {
        const search = await measureNoteSearch(warmPage, seed.searchWord);
        noteSearchRuns.push(search.ms);
        noteSearchMeta = { countText: search.countText, rows: search.rows };
      }
    }
    metrics.push(
      metric('note_list_initial', noteWarm.initialMs, noteInitialRuns, {
        meta: {
          notes: DATASET.activeNotes,
          cdpSample: noteDiff,
          note: 'small tables + 45k notes read first, cards/tags streamed in chunks, virtual rows + overscan painted'
        }
      })
    );
    metrics.push(
      metric('note_search_input', noteWarm.searchMs, noteSearchRuns, {
        meta: {
          query: seed.searchWord,
          ...noteSearchMeta,
          cpuProfileTop: noteSearchProfile,
          note: 'input event → filtered virtual rows painted; lazy searchText over all notes'
        }
      })
    );
    metrics.push(
      metric('note_list_scroll_bottom', noteWarm.scrollMs, noteScrollRuns, {
        meta: { ...noteScrollMeta, note: 'scroll container to bottom + 2 frames' }
      })
    );
    metrics.push(
      metric('note_list_scroll_jump', null, noteScrollJumpRuns, {
        targetMs: 100,
        meta: { ...noteScrollJumpMeta, note: 'worst of 6 large scroll jumps + 2 frames' }
      })
    );

    // --- Item 9: offline SPA navigation with the same actions ---
    await warmContext.setOffline(true);
    await warmPage.waitForFunction(
      () => {
        const text = document.querySelector('button.status')?.textContent ?? '';
        return text.includes('오프라인');
      },
      undefined,
      { timeout: 20_000, polling: 10 }
    );
    const offlineHomeRuns: number[] = [];
    const offlineStudyRuns: number[] = [];
    const offlineRateRuns: number[] = [];
    const offlineNoteRuns: number[] = [];
    const offlineSearchRuns: number[] = [];
    let offlineWarm: Record<string, number> | null = null;
    const offlineCycles = RUNS + 1;
    for (let index = 0; index < offlineCycles; index += 1) {
      const homeMs = await measureSpaTrigger(
        warmPage,
        'nav[aria-label="주요 메뉴"] a[href="/"]',
        'homeSummary'
      );
      // Wait for deck table before clicking the study link.
      await warmPage.waitForSelector(`a.deck-link[href="/study/${seed.dueDeckId}"]`, {
        timeout: 30_000
      });
      const studyMs = await measureSpaTrigger(
        warmPage,
        `a.deck-link[href="/study/${seed.dueDeckId}"]`,
        'studyCard'
      );
      await warmPage.waitForSelector('button.reveal-button', { timeout: 20_000 });
      await revealAndWaitRatingReady(warmPage);
      const rateMs = await measureRateNextCard(warmPage);
      await warmPage.locator('button.exit').click();
      await warmPage.waitForFunction(
        () => Boolean(document.querySelector('nav[aria-label="주요 메뉴"] a[href="/notes"]')),
        undefined,
        { timeout: 30_000, polling: 10 }
      );
      const noteMs = await measureSpaTrigger(
        warmPage,
        'nav[aria-label="주요 메뉴"] a[href="/notes"]',
        'noteList'
      );
      const search = await measureNoteSearch(warmPage, seed.searchWord);
      if (index === 0) {
        offlineWarm = {
          home: homeMs,
          study: studyMs,
          rate: rateMs,
          notes: noteMs,
          search: search.ms
        };
        debugLog(
          `offline warmup home=${homeMs} study=${studyMs} rate=${rateMs} notes=${noteMs} search=${search.ms}`
        );
        // Need to leave notes to remount home next cycle: home link first at loop top works.
      } else {
        offlineHomeRuns.push(homeMs);
        offlineStudyRuns.push(studyMs);
        offlineRateRuns.push(rateMs);
        offlineNoteRuns.push(noteMs);
        offlineSearchRuns.push(search.ms);
      }
    }
    const offlineMetaBase = { offline: true, navigation: 'SPA link (no document reload)' };
    metrics.push(
      metric('offline_home_summary', offlineWarm?.home ?? null, offlineHomeRuns, {
        targetMs: 200,
        meta: offlineMetaBase
      })
    );
    metrics.push(
      metric('offline_study_first_card', offlineWarm?.study ?? null, offlineStudyRuns, {
        targetMs: 200,
        meta: offlineMetaBase
      })
    );
    metrics.push(
      metric('offline_study_rate_next_card', offlineWarm?.rate ?? null, offlineRateRuns, {
        targetMs: 100,
        meta: { ...offlineMetaBase, localOnly: 'writes outbox, no network' }
      })
    );
    metrics.push(
      metric('offline_note_list_initial', offlineWarm?.notes ?? null, offlineNoteRuns, {
        meta: offlineMetaBase
      })
    );
    metrics.push(
      metric('offline_note_search_input', offlineWarm?.search ?? null, offlineSearchRuns, {
        meta: { ...offlineMetaBase, query: seed.searchWord }
      })
    );

    const report = {
      generatedAt: new Date().toISOString(),
      environment: {
        node: process.version,
        platform: `${process.platform} ${process.arch}`,
        cpu: cpus()[0]?.model ?? 'unknown',
        cpuCount: cpus().length,
        totalMemMb: Math.round(totalmem() / (1024 * 1024)),
        freeMemMbBefore: Math.round(freemem() / (1024 * 1024)),
        chromium: browserVersion,
        headless: process.env.PERF_HEADLESS !== '0',
        viewport: '1280x800 desktop',
        port: PORT,
        buildPresent: true
      },
      dataset: {
        anchor: ANCHOR,
        anchorIso: new Date(ANCHOR).toISOString(),
        seedMs: round(seedMs, 1),
        definition: DATASET
      },
      runs: RUNS,
      metrics
    };
    const resultPath = process.env.PERF_RESULT_PATH;
    if (resultPath) writeFileSync(resultPath, JSON.stringify(report, null, 2));
    for (const item of metrics) {
      console.log(
        `${item.name.padEnd(34)} median=${item.medianMs.toFixed(2)}ms max=${item.maxMs.toFixed(2)}ms warmup=${
          item.warmupMs === null ? '-' : item.warmupMs.toFixed(2) + 'ms'
        }${item.targetMs ? ` target=${item.targetMs}ms` : ''}`
      );
    }
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await stopChild(child);
    if (process.env.PERF_DEBUG && childStderr.trim().length > 0) {
      process.stderr.write(`[app stderr]\n${childStderr}\n`);
    }
    removePerfTempDir(ROOT);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  removePerfTempDir(ROOT);
  process.exitCode = 1;
});
