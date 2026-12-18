/**
 * Shared E2E helpers (docs/H 9절).
 *
 * The app server owns the temp `E2E_DATA_DIR`. Tests seed the same SQLite file
 * after the webServer is ready, then either attach a seeded session cookie or
 * walk the real login form. Nothing here touches the production `/data`.
 */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page
} from '@playwright/test';
import { computeCards, extractSortText } from '../../src/lib/core/cardgen/index.js';
import { uuidv7 } from '../../src/lib/core/ids/uuidv7.js';
import { builtinNoteType, type BuiltinNoteTypeId } from '../../src/lib/core/notetype/index.js';
import { checksum, normalizeTag } from '../../src/lib/core/text/normalize.js';
import { seedTestSession, TEST_PASSWORD } from '../../src/lib/server/auth/testing.js';
import { SESSION_COOKIE } from '../../src/lib/server/auth/session.js';
import { openDatabase, type AppDatabase } from '../../src/lib/server/db/client.js';
import {
  card,
  deck,
  media,
  note,
  noteTag,
  noteType,
  noteTypeVersion,
  reviewLog,
  serverSyncState,
  settings as settingsTable
} from '../../src/lib/server/db/schema.js';
import { nextServerSeq } from '../../src/lib/server/db/seq.js';
import { addFromMcp, markPendingDelete } from '../../src/lib/server/service/notes/index.js';
import { SYNC_PROTOCOL } from '../../src/lib/shared/limits.js';
import { SETTINGS_DEFAULTS } from '../../src/lib/shared/settings.js';
import type { NoteTypeDefinition } from '../../src/lib/shared/types.js';

export { TEST_PASSWORD };

const dataDirEnv = process.env.E2E_DATA_DIR;
if (!dataDirEnv) {
  throw new Error('E2E_DATA_DIR is not set by playwright.config.ts');
}

export const BASE_URL = `http://127.0.0.1:${process.env.E2E_PORT ?? 4173}`;
export const DATA_DIR: string = dataDirEnv;
let sequence = 0;

export function unique(prefix: string): string {
  sequence += 1;
  return `${prefix} ${Date.now().toString(36)}-${sequence}-${Math.random().toString(36).slice(2, 6)}`;
}

function isSqliteBusy(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && (code.startsWith('SQLITE_BUSY') || code === 'SQLITE_LOCKED')) {
    return true;
  }
  return /database is locked|database table is locked/i.test(error.message);
}

/**
 * Opens the shared E2E SQLite file for a test helper. The app server writes
 * the same file concurrently; a deferred read→write transaction can fail
 * immediately with SQLITE_BUSY_SNAPSHOT even with busy_timeout, so retry
 * transient busy/locked errors on a fresh connection.
 */
export async function withDb<T>(fn: (db: AppDatabase) => Promise<T> | T): Promise<T> {
  const attempts = 6;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const opened = openDatabase(join(DATA_DIR, 'srs.db'));
    try {
      return await fn(opened.db);
    } catch (error) {
      lastError = error;
      if (!isSqliteBusy(error) || attempt === attempts - 1) throw error;
    } finally {
      opened.sqlite.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** Math.min(attempt, 4)));
  }
  throw lastError;
}

export interface SeedSessionOptions {
  deviceId?: string;
  name?: string;
  revokedAt?: number | null;
}

export async function seedSession(options: SeedSessionOptions = {}) {
  return withDb((db) =>
    seedTestSession(db, {
      deviceId: options.deviceId,
      name: options.name ?? 'E2E device',
      revokedAt: options.revokedAt ?? null,
      now: Date.now()
    })
  );
}

export async function serverEpoch(): Promise<string> {
  return withDb((db) => {
    const row = db.select().from(serverSyncState).get();
    if (!row) throw new Error('server_sync_state is not initialized');
    return row.epoch;
  });
}

export async function serverLastSeq(): Promise<number> {
  return withDb((db) => {
    const row = db.select().from(serverSyncState).get();
    if (!row) throw new Error('server_sync_state is not initialized');
    return row.lastSeq;
  });
}

/**
 * The server's job scheduler writes a first daily backup right after startup
 * when no backup exists (G 3절). Specs that assert the "no backup recorded"
 * state call this first so they do not depend on whether that startup backup
 * already ran. Only daily `srs-YYYYMMDD.db` files are removed.
 */
export function removeServerBackups(): void {
  const dir = join(DATA_DIR, 'backups');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (/^srs-\d{8}\.db$/.test(name)) rmSync(join(dir, name), { force: true });
  }
}

/**
 * Restores the shared server settings row to its defaults. Specs that edit
 * settings call this before/after each test so one test's saved values never
 * leak into the next through the shared E2E SQLite file.
 */
export async function resetServerSettings(): Promise<void> {
  await withDb((db) => {
    db.transaction(
      (tx) => {
        const existing = tx
          .select({ id: settingsTable.id })
          .from(settingsTable)
          .where(eq(settingsTable.id, 'singleton'))
          .get();
        if (!existing) return;
        tx.update(settingsTable)
          .set({
            updatedAt: Date.now(),
            serverSeq: nextServerSeq(tx),
            timezone: SETTINGS_DEFAULTS.timezone,
            dayStartHour: SETTINGS_DEFAULTS.dayStartHour,
            theme: SETTINGS_DEFAULTS.theme,
            mcpNotesAsDraft: true,
            desiredRetention: SETTINGS_DEFAULTS.desiredRetention,
            learningSteps: SETTINGS_DEFAULTS.learningSteps,
            relearningSteps: SETTINGS_DEFAULTS.relearningSteps,
            maximumInterval: SETTINGS_DEFAULTS.maximumInterval,
            enableFuzz: true,
            newPerDay: SETTINGS_DEFAULTS.newPerDay,
            reviewsPerDay: SETTINGS_DEFAULTS.reviewsPerDay,
            burySiblings: true,
            leechThreshold: SETTINGS_DEFAULTS.leechThreshold,
            leechAction: SETTINGS_DEFAULTS.leechAction,
            model: SETTINGS_DEFAULTS.model,
            weights: [],
            weightsVersion: SETTINGS_DEFAULTS.weightsVersion
          })
          .where(eq(settingsTable.id, 'singleton'))
          .run();
      },
      { behavior: 'immediate' }
    );
  });
}

export async function serverCounts(): Promise<{
  notes: number;
  cards: number;
  media: number;
  reviews: number;
}> {
  return withDb((db) => ({
    notes: db.select().from(note).all().length,
    cards: db.select().from(card).all().length,
    media: db.select().from(media).all().length,
    reviews: db.select().from(reviewLog).all().length
  }));
}

export async function serverNoteCount(notetype: string): Promise<number> {
  return withDb(
    (db) =>
      db
        .select()
        .from(note)
        .all()
        .filter((row) => row.notetype === notetype).length
  );
}

export async function serverDeckRow(id: string) {
  return withDb((db) =>
    db
      .select()
      .from(deck)
      .all()
      .find((row) => row.id === id)
  );
}

export async function serverNoteRow(id: string) {
  return withDb((db) =>
    db
      .select()
      .from(note)
      .all()
      .find((row) => row.id === id)
  );
}

export async function serverCardRows(noteId: string) {
  return withDb((db) =>
    db
      .select()
      .from(card)
      .all()
      .filter((row) => row.noteId === noteId)
  );
}

export async function serverCardRow(cardId: string) {
  return withDb((db) =>
    db
      .select()
      .from(card)
      .all()
      .find((row) => row.id === cardId)
  );
}

export async function serverNoteTagRows(noteId: string) {
  return withDb((db) =>
    db
      .select()
      .from(noteTag)
      .all()
      .filter((row) => row.noteId === noteId)
  );
}

export async function serverReviewLogRows(cardId: string) {
  return withDb((db) =>
    db
      .select()
      .from(reviewLog)
      .all()
      .filter((row) => row.cardId === cardId)
  );
}

export async function serverNoteTypeRow(id: string) {
  return withDb((db) =>
    db
      .select()
      .from(noteType)
      .all()
      .find((row) => row.id === id)
  );
}

export async function serverNoteTypeVersionRows(typeId: string) {
  return withDb((db) =>
    db
      .select()
      .from(noteTypeVersion)
      .all()
      .filter((row) => row.typeId === typeId)
  );
}

export interface LocalOutboxRow {
  device_seq: number;
  kind: string;
  entity: string;
  entity_id: string;
  payload: Record<string, unknown>;
  client_time: number;
}

export interface LocalSyncStateRow {
  id: 'singleton';
  device_id: string;
  next_device_seq: number;
  ack_seq: number;
  last_server_seq: number;
  server_epoch: string;
  last_backup_at: number | null;
  clock_offset_ms: number;
  protocol: number;
}

export async function localRows<T = Record<string, unknown>>(
  page: Page,
  storeName: string
): Promise<T[]> {
  await waitForDimsStores(page, [storeName]);
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<unknown[]>((resolve, reject) => {
        const tx = db.transaction(name, 'readonly');
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, storeName) as Promise<T[]>;
}

export async function localOutbox(page: Page): Promise<LocalOutboxRow[]> {
  return localRows<LocalOutboxRow>(page, 'outbox');
}

export async function localSyncState(page: Page): Promise<LocalSyncStateRow> {
  const rows = await localRows<LocalSyncStateRow>(page, 'sync_state');
  const row = rows.find((item) => item.id === 'singleton');
  if (!row) throw new Error('local sync_state singleton is missing');
  return row;
}

export async function attachSession(context: BrowserContext, token: string): Promise<void> {
  await context.addCookies([
    {
      name: SESSION_COOKIE,
      value: token,
      url: BASE_URL,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax'
    }
  ]);
}

export async function ensureDeck(name: string): Promise<string> {
  const existing = await withDb((db) =>
    db
      .select()
      .from(deck)
      .all()
      .find((row) => row.name === name && row.deletedAt === null)
  );
  if (existing) return existing.id;
  return seedDeck({ name });
}

export async function seedDeck(input: {
  id?: string;
  name: string;
  groupName?: string | null;
}): Promise<string> {
  const id = input.id ?? uuidv7(Date.now());
  await withDb((db) => {
    db.transaction(
      (tx) => {
        tx.insert(deck)
          .values({
            id,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            deletedAt: null,
            deviceId: null,
            serverSeq: nextServerSeq(tx),
            groupName: input.groupName ?? null,
            name: input.name,
            description: ''
          })
          .run();
      },
      { behavior: 'immediate' }
    );
  });
  return id;
}

export async function seedCustomType(input: {
  name: string;
  definition: NoteTypeDefinition;
}): Promise<{ typeId: string; versionId: string }> {
  const typeId = `zz-${uuidv7(Date.now())}`;
  const versionId = uuidv7(Date.now());
  await withDb((db) => {
    db.transaction(
      (tx) => {
        tx.insert(noteType)
          .values({
            id: typeId,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            deletedAt: null,
            deviceId: null,
            serverSeq: nextServerSeq(tx),
            name: input.name,
            currentVersionId: versionId,
            archivedAt: null
          })
          .run();
        tx.insert(noteTypeVersion)
          .values({
            id: versionId,
            typeId,
            parentId: null,
            definition: input.definition,
            createdAt: Date.now(),
            deviceId: null,
            serverSeq: nextServerSeq(tx)
          })
          .run();
      },
      { behavior: 'immediate' }
    );
  });
  return { typeId, versionId };
}

export interface SeedNoteInput {
  deckId: string;
  notetype: BuiltinNoteTypeId | string;
  fields: Record<string, string>;
  versionId?: string;
  definition?: NoteTypeDefinition;
  tags?: string[];
  status?: string;
  cardOverrides?: Partial<{
    state: number;
    suspended: boolean;
    lapses: number;
    dueAt: number;
  }>;
}

export async function seedNote(input: SeedNoteInput): Promise<{
  noteId: string;
  cardIds: string[];
}> {
  const builtin = input.definition === undefined ? builtinNoteType(input.notetype) : undefined;
  const versionId = input.versionId ?? builtin?.versionId;
  const definition = input.definition ?? builtin?.definition;
  if (!versionId || !definition) {
    throw new Error(`missing version/definition for ${input.notetype}`);
  }

  const noteId = uuidv7(Date.now());
  const cards = await computeCards(
    { id: noteId, notetype: input.notetype, fields: input.fields },
    { id: versionId, typeId: input.notetype, definition }
  );
  const sortText = extractSortText(
    { id: noteId, notetype: input.notetype, fields: input.fields },
    { id: versionId, typeId: input.notetype, definition }
  );
  const noteChecksum = await checksum(sortText);
  const now = Date.now();

  await withDb((db) => {
    db.transaction(
      (tx) => {
        tx.insert(note)
          .values({
            id: noteId,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
            deviceId: null,
            serverSeq: nextServerSeq(tx),
            deckId: input.deckId,
            notetype: input.notetype,
            versionId,
            fields: input.fields,
            sortText,
            checksum: noteChecksum,
            status: input.status ?? 'active',
            source: 'ui',
            sourceRef: null
          })
          .run();

        for (const computed of cards) {
          tx.insert(card)
            .values({
              id: computed.id,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
              deviceId: null,
              serverSeq: nextServerSeq(tx),
              noteId,
              templateId: computed.templateId,
              cardOrd: computed.cardOrd,
              deckId: input.deckId,
              state: input.cardOverrides?.state ?? 0,
              dueAt: input.cardOverrides?.dueAt ?? now,
              stability: null,
              stabilityFast: null,
              difficulty: null,
              step: 0,
              reps: 0,
              lapses: input.cardOverrides?.lapses ?? 0,
              lastReviewAt: null,
              suspended: input.cardOverrides?.suspended ?? false,
              buriedUntil: null,
              modelVersion: 'FSRS-7'
            })
            .run();
        }

        for (const tag of new Set((input.tags ?? []).map(normalizeTag).filter(Boolean))) {
          tx.insert(noteTag)
            .values({
              noteId,
              tag,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
              deviceId: null,
              serverSeq: nextServerSeq(tx)
            })
            .run();
        }
      },
      { behavior: 'immediate' }
    );
  });

  return { noteId, cardIds: cards.map((item) => item.id) };
}

/** Creates a `draft` note through the MCP service path (source=mcp). */
export async function seedMcpDraftNote(input: {
  deckId: string;
  front: string;
  back: string;
}): Promise<string> {
  return withDb(async (db) => {
    const result = await addFromMcp(
      { db, now: Date.now(), actor: 'mcp', tokenId: null },
      {
        notes: [
          {
            deck_id: input.deckId,
            notetype: 'basic',
            fields: { front: input.front, back: input.back }
          }
        ],
        activate: false
      }
    );
    if (result.errors.length > 0 || result.added.length === 0) {
      throw new Error(`seedMcpDraftNote failed: ${JSON.stringify(result.errors)}`);
    }
    return result.added[0]!.note_id;
  });
}

/** Moves an existing server note to `pending_delete` through the MCP service path. */
export async function seedMcpPendingDelete(noteId: string): Promise<void> {
  await withDb((db) => {
    const result = markPendingDelete({ db, now: Date.now(), actor: 'mcp', tokenId: null }, [
      noteId
    ]);
    if (!result.updated.includes(noteId) && !(result.unchanged ?? []).includes(noteId)) {
      throw new Error(`seedMcpPendingDelete failed for ${noteId}`);
    }
  });
}

export interface OpenDeviceOptions {
  path?: string;
  name?: string;
}

export interface OpenedDevice {
  context: BrowserContext;
  page: Page;
  session: Awaited<ReturnType<typeof seedSession>>;
}

/** Seeded session + cookie + first pull on an existing context. */
export async function openDeviceContext(
  context: BrowserContext,
  options: OpenDeviceOptions = {}
): Promise<OpenedDevice> {
  const session = await seedSession({ name: options.name ?? 'E2E device' });
  await attachSession(context, session.token);
  const page = await context.newPage();

  // The (local) layout gates on the local `sync_state.device_id`, not on the
  // session cookie. `/login` creates the Dexie schema without the gate, so we
  // can seed the device id there and then enter the offline route group.
  await page.goto('/login');
  await seedLocalDevice(page, session.deviceId);
  const epoch = await serverEpoch();
  await primeServerEpoch(page, epoch);
  await page.goto('/');
  await waitForLocalCopy(page);
  await waitForLocalPull(page, { deviceId: session.deviceId, epoch });
  // A second navigation with the cursor already persisted renders home/study
  // against the finished copy.
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '노트', exact: true })).toBeVisible({
    timeout: 20_000
  });
  await page.goto(options.path ?? '/');
  return { context, page, session };
}

/** Seeded session + cookie + first pull. Use when the login form is not under test. */
export async function openWithSession(
  context: BrowserContext,
  options: OpenDeviceOptions = {}
): Promise<Page> {
  return (await openDeviceContext(context, options)).page;
}

/**
 * Opens a second isolated device (fresh context, session and IndexedDB copy)
 * with the same viewport/input mode as the current Playwright project. Used by
 * the two-device sync scenarios (H 9절 15 included).
 */
export async function openSecondDevice(
  browser: Browser,
  options: OpenDeviceOptions = {}
): Promise<OpenedDevice> {
  const use = test.info().project.use;
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: use.viewport,
    screen: use.screen,
    hasTouch: use.hasTouch,
    isMobile: use.isMobile
  });
  return openDeviceContext(context, options);
}

/**
 * Virtual-scroll aware lookup for a P04 note row. Returns the visible row when
 * it is already mounted and otherwise scrolls the fixed-height list until the
 * row enters the rendered window (docs/J 8절 "노트 목록").
 */
export async function revealNoteRow(page: Page, text: string): Promise<Locator> {
  const isPhone = await page.evaluate(
    () =>
      document.documentElement.dataset.device === 'phone' ||
      window.matchMedia('(max-width: 767px)').matches
  );
  const rowSelector = isPhone
    ? 'ul.card-list li.note-card[data-note-card]'
    : 'table[aria-label="노트 목록"] tbody tr[data-note-row]';
  const scrollerSelector = isPhone ? '.card-scroller' : '.table-wrap';
  const row = page.locator(rowSelector).filter({ hasText: text });
  await expect(page.locator('.notes-screen p.count')).toHaveText(/^\d+ \/ \d+개$/, {
    timeout: 20_000
  });
  if ((await row.count()) > 0) return row.first();

  const found = await page.evaluate(
    async ({ rowSelector, scrollerSelector, text }) => {
      const scroller = document.querySelector<HTMLElement>(scrollerSelector);
      if (!scroller) return false;
      const hasRow = () =>
        Array.from(document.querySelectorAll<HTMLElement>(rowSelector)).some((element) =>
          (element.textContent ?? '').includes(text)
        );
      const frame = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const step = Math.max(120, Math.floor(scroller.clientHeight * 0.9));
      if (scroller.scrollTop > 0) {
        scroller.scrollTop = 0;
        await frame();
        if (hasRow()) return true;
      }
      let position = scroller.scrollTop;
      while (position < max) {
        position = Math.min(max, position + step);
        scroller.scrollTop = position;
        await frame();
        if (hasRow()) return true;
      }
      return hasRow();
    },
    { rowSelector, scrollerSelector, text }
  );
  if (found) {
    await expect(row.first()).toBeVisible();
    return row.first();
  }
  throw new Error(`note row not found in virtual list: ${text}`);
}

export async function waitForLocalCopy(page: Page): Promise<void> {
  await waitForDimsStores(page, ['settings']);
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('dims');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            return await new Promise<boolean>((resolve, reject) => {
              const tx = db.transaction('settings', 'readonly');
              const request = tx.objectStore('settings').count();
              request.onsuccess = () => resolve(request.result > 0);
              request.onerror = () => reject(request.error);
            });
          } finally {
            db.close();
          }
        }),
      { timeout: 20_000 }
    )
    .toBe(true);
}

/**
 * Waits until the initial pull has persisted the server cursor, epoch and
 * device id in the local `sync_state` row. Replaces fixed post-navigation waits.
 */
export async function waitForLocalPull(
  page: Page,
  expected: { deviceId: string; epoch: string }
): Promise<void> {
  const targetSeq = await serverLastSeq();
  await expect
    .poll(
      async () => {
        const rows = await localRows<LocalSyncStateRow>(page, 'sync_state');
        const row = rows.find((item) => item.id === 'singleton');
        if (!row) return '';
        const cursor = row.last_server_seq >= targetSeq ? 'done' : String(row.last_server_seq);
        return `${row.device_id}|${row.server_epoch}|${cursor}`;
      },
      { timeout: 20_000 }
    )
    .toBe(`${expected.deviceId}|${expected.epoch}|done`);
}

/** First pull also sends `epoch`; empty epoch is rejected by the pull schema. */
export async function primeServerEpoch(page: Page, epoch: string): Promise<void> {
  await waitForDimsStores(page, ['sync_state']);
  await page.evaluate(
    async ({ value, protocol }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('dims');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('sync_state', 'readwrite');
          const store = tx.objectStore('sync_state');
          const read = store.get('singleton');
          read.onsuccess = () => {
            store.put({
              id: 'singleton',
              device_id: '',
              next_device_seq: 1,
              ack_seq: 0,
              last_server_seq: 0,
              last_backup_at: null,
              clock_offset_ms: 0,
              protocol,
              ...(read.result ?? {}),
              server_epoch: value
            });
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { value: epoch, protocol: SYNC_PROTOCOL }
  );
}

/** Dexie schema v2 stores (`src/lib/client/db/dexie.ts`). */
const DIMS_STORES = [
  'settings',
  'deck',
  'note_type',
  'note_type_version',
  'note',
  'card',
  'note_tag',
  'review_log',
  'review_undo',
  'media',
  'outbox',
  'media_cache',
  'schema_inbox',
  'schema_conflict',
  'sync_state'
] as const;

async function dimsStoresReady(page: Page, stores: readonly string[]): Promise<boolean> {
  return page.evaluate(async (names) => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'dims')) return false;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dims');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return names.every((name) => db.objectStoreNames.contains(name));
    } finally {
      db.close();
    }
  }, stores);
}

/**
 * Waits until Dexie has created (or upgraded) the `dims` schema with the named
 * stores. Raw `indexedDB.open('dims')` before that point would create an empty
 * v1 database and block Dexie's upgrade.
 *
 * Polls with `expect.poll` over `page.evaluate`: Playwright's `waitForFunction`
 * treats a truthy Promise returned by an async predicate as success without
 * awaiting it, so an `async` predicate never waits.
 */
export async function waitForDimsStores(page: Page, stores: readonly string[]): Promise<void> {
  await expect.poll(async () => dimsStoresReady(page, stores), { timeout: 10_000 }).toBe(true);
}

export async function waitForDimsDb(page: Page): Promise<void> {
  await waitForDimsStores(page, DIMS_STORES);
}

export async function seedLocalDevice(page: Page, deviceId: string): Promise<void> {
  await waitForDimsStores(page, ['sync_state']);
  await page.evaluate(
    async ({ id, protocol }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('dims');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('sync_state', 'readwrite');
          tx.objectStore('sync_state').put({
            id: 'singleton',
            device_id: id,
            next_device_seq: 1,
            ack_seq: 0,
            last_server_seq: 0,
            server_epoch: '',
            last_backup_at: null,
            clock_offset_ms: 0,
            protocol
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { id: deviceId, protocol: SYNC_PROTOCOL }
  );
}

export async function login(page: Page, password = TEST_PASSWORD): Promise<void> {
  await prepareLogin(page);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}

/**
 * Opens the login form without seeding a device id or server epoch. A fresh
 * IndexedDB must be able to complete its first login through the real form.
 */
export async function prepareLogin(page: Page): Promise<void> {
  await page.goto('/login');
  await waitForDimsDb(page);
}

/** Waits for the first pull to deliver at least one deck row. */
export async function waitForHome(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: '오늘의 학습' })).toBeVisible({
    timeout: 20_000
  });
}

export async function waitForDeck(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('link', { name })).toBeVisible({ timeout: 20_000 });
}

/** Phone 360px layout guard (H 9절): no page-level horizontal overflow. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const size = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth
  }));
  expect(
    size.documentWidth,
    `document scrollWidth ${size.documentWidth} exceeds innerWidth ${size.innerWidth}`
  ).toBeLessThanOrEqual(size.innerWidth);
  expect(
    size.bodyWidth,
    `body scrollWidth ${size.bodyWidth} exceeds innerWidth ${size.innerWidth}`
  ).toBeLessThanOrEqual(size.innerWidth);
}

export async function syncNow(page: Page): Promise<void> {
  const status = page.locator('button.status').first();
  await expect(status).toBeVisible();
  await status.click();
}

export async function waitForSynced(page: Page): Promise<void> {
  const status = page.locator('button.status').first();
  await expect(status).toBeVisible();
  await expect.poll(async () => status.innerText(), { timeout: 20_000 }).toMatch(/동기화 완료/);
  await expect.poll(async () => status.innerText(), { timeout: 20_000 }).not.toMatch(/동기화 중/);
  await expect
    .poll(async () => status.innerText(), { timeout: 20_000 })
    .not.toMatch(/미전송 [1-9]/);
}

export function statusText(page: Page): Promise<string> {
  return page
    .locator('button.status')
    .first()
    .textContent()
    .then((text) => text ?? '');
}

export async function goOffline(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(true);
  await expect.poll(async () => await statusText(page), { timeout: 10_000 }).toContain('오프라인');
}

export async function goOnline(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(false);
  await expect
    .poll(async () => await statusText(page), { timeout: 10_000 })
    .not.toContain('오프라인');
}

/**
 * Clicks C1 to request a manual sync and waits until it reports a settled
 * synced state with no pending ops. Callers that need server/local evidence
 * still poll the concrete row they expect.
 */
export async function syncNowAndWait(page: Page): Promise<void> {
  const pullResponse = page.waitForResponse(
    (response) => {
      const request = response.request();
      const url = new URL(response.url());
      return (
        request.method() === 'GET' &&
        url.pathname === '/api/v1/sync/pull' &&
        url.searchParams.get('counts') === '1'
      );
    },
    { timeout: 30_000 }
  );
  await syncNow(page);
  await pullResponse;
  await expect
    .poll(
      async () => {
        const text = await statusText(page);
        return (
          text.includes('동기화 완료') && !text.includes('동기화 중') && !/미전송 [1-9]/.test(text)
        );
      },
      { timeout: 30_000 }
    )
    .toBe(true);
}

export function mediaStatusText(page: Page) {
  return page.locator('button.status').first().innerText();
}

/** Files a Markdown field by its definition field id (P05 uses `field-<id>`). */
export async function fillField(page: Page, fieldId: string, value: string): Promise<void> {
  await page.locator(`#field-${fieldId}`).fill(value);
}

export async function chooseNoteType(page: Page, typeId: string): Promise<void> {
  await page.getByLabel('노트 유형').selectOption(typeId);
}

/**
 * Waits for the editor's debounced preview/validation to catch up with the
 * typed values (required-field warnings appear until the debounce runs).
 */
export async function waitForNoteSaveReady(page: Page): Promise<void> {
  await expect(page.getByText('필수 값이 비어 있습니다')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByText('카드가 0장이라 저장할 수 없습니다')).toHaveCount(0, {
    timeout: 10_000
  });
}

export async function saveNote(page: Page): Promise<void> {
  await expect(page.getByText('저장되지 않은 변경')).toHaveCount(1, { timeout: 10_000 });
  await waitForNoteSaveReady(page);
  await page.getByRole('button', { name: /^(노트 저장|변경 사항 저장|저장)$/ }).click();
  await expect(page.getByText('저장되지 않은 변경')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByText('저장했습니다', { exact: false })).toBeVisible({
    timeout: 10_000
  });
}

export async function revealAndRate(page: Page, rating: '다시' | '어려움' | '좋음' | '쉬움') {
  await page.getByRole('button', { name: '정답 보기', exact: true }).click();
  const ratingButton = page.getByRole('button', { name: new RegExp(`^${rating}`) });
  await expect(ratingButton).toBeEnabled({ timeout: 10_000 });
  await ratingButton.click();
}

/**
 * Rates the visible card and waits for the next front or completion. The study
 * screen disables rating controls for 300ms after reveal, so wait for enabled
 * rather than sleeping through the guard.
 */
export async function rateCurrent(
  page: Page,
  rating: '다시' | '어려움' | '좋음' | '쉬움' = '좋음'
): Promise<void> {
  const reveal = page.getByRole('button', { name: '정답 보기', exact: true });
  const finished = page.getByRole('heading', { name: '오늘 학습 끝' });
  const ratingButton = page.getByRole('button', { name: new RegExp(`^${rating}`) });
  await expect
    .poll(
      async () => (await reveal.count()) + (await finished.count()) + (await ratingButton.count()),
      { timeout: 10_000 }
    )
    .toBeGreaterThan(0);
  if ((await reveal.count()) > 0) {
    await reveal.click();
  } else if ((await ratingButton.count()) === 0) {
    throw new Error(`no study card to rate: "${rating}"`);
  }

  await expect(ratingButton).toBeEnabled({ timeout: 10_000 });
  await ratingButton.click();
  await expect
    .poll(
      async () =>
        (await page.getByRole('button', { name: '정답 보기', exact: true }).count()) +
        (await page.getByRole('heading', { name: '오늘 학습 끝' }).count()),
      { timeout: 10_000 }
    )
    .toBeGreaterThan(0);
}

export async function openMoreMenu(page: Page): Promise<void> {
  const details = page.locator('details.more');
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('summary[aria-label="더보기"]').click();
  }
}

export async function undoLast(page: Page): Promise<void> {
  await openMoreMenu(page);
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
}

/** Tab until the focused element matches `pattern` (keyboard-only scenario). */
export async function tabTo(
  page: Page,
  pattern: RegExp,
  options: { shift?: boolean; max?: number } = {}
): Promise<void> {
  const max = options.max ?? 120;
  for (let index = 0; index < max; index += 1) {
    await page.keyboard.press(options.shift ? 'Shift+Tab' : 'Tab');
    const info = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      const labels =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
          ? Array.from(active.labels ?? [])
              .map((label) => label.textContent ?? '')
              .join(' ')
          : '';
      return {
        text: active?.textContent?.trim() ?? '',
        aria: active?.getAttribute('aria-label') ?? '',
        id: active?.id ?? '',
        tag: active?.tagName ?? '',
        href: active?.getAttribute('href') ?? '',
        labels
      };
    });
    if (
      pattern.test(`${info.text} ${info.aria} ${info.id} ${info.tag} ${info.href} ${info.labels}`)
    ) {
      return;
    }
  }
  throw new Error(`tabTo: could not focus ${pattern}`);
}

export async function tabToHref(
  page: Page,
  href: string,
  options: { shift?: boolean; max?: number } = {}
): Promise<void> {
  const max = options.max ?? 120;
  for (let index = 0; index < max; index += 1) {
    await page.keyboard.press(options.shift ? 'Shift+Tab' : 'Tab');
    const activeHref = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.getAttribute('href') ?? ''
    );
    if (activeHref === href) return;
  }
  throw new Error(`tabToHref: could not focus ${href}`);
}

export async function selectWithKeyboard(
  page: Page,
  labelPattern: RegExp,
  optionText: string
): Promise<void> {
  // The option list fills from IndexedDB asynchronously; keys pressed before the
  // option exists cannot select it (flaky on slow CI runners).
  await expect(page.locator('select option', { hasText: optionText }).first()).toBeAttached({
    timeout: 15_000
  });
  await tabTo(page, labelPattern);
  const target = await page.evaluate((text) => {
    const select = document.activeElement as HTMLSelectElement | null;
    if (!select || select.tagName !== 'SELECT') return null;
    const texts = Array.from(select.options).map((option) => option.textContent ?? '');
    const targetIndex = texts.findIndex((option) => option.includes(text));
    if (targetIndex < 0) return null;
    const targetText = texts[targetIndex]!;
    let prefix = targetText;
    for (let length = 1; length <= targetText.length; length += 1) {
      const candidate = targetText.slice(0, length).toLowerCase();
      if (
        texts.every(
          (option, index) => index === targetIndex || !option.toLowerCase().startsWith(candidate)
        )
      ) {
        prefix = targetText.slice(0, length);
        break;
      }
    }
    return {
      alreadySelected: select.selectedOptions[0]?.textContent?.includes(text) ?? false,
      prefix
    };
  }, optionText);
  if (!target) {
    throw new Error(`selectWithKeyboard: focused select does not contain ${optionText}`);
  }
  if (target.alreadySelected) return;

  const selectedText = () =>
    page.evaluate(
      () =>
        (document.activeElement as HTMLSelectElement | null)?.selectedOptions?.[0]?.textContent ??
        ''
    );
  await page.keyboard.type(target.prefix);
  try {
    await expect
      .poll(selectedText, { timeout: 2_000, intervals: [10, 20, 50] })
      .toContain(optionText);
  } catch {
    throw new Error(`selectWithKeyboard: could not select ${optionText}`);
  }
}
