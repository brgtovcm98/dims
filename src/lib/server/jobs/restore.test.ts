import Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { count, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { OpenedDatabase } from '../db/client.js';
import { openDatabase } from '../db/client.js';
import { openInitializedDatabase } from '../db/initialize.js';
import { deck, serverSyncState } from '../db/schema.js';
import { isDomainError } from '../service/errors.js';
import { pullSync } from '../service/sync/pull.js';
import { SYNC_PROTOCOL } from '../../shared/limits.js';

const FULL_MIGRATIONS = resolve(process.cwd(), 'drizzle');
const SCRIPT = resolve(process.cwd(), 'scripts/restore-backup.mjs');
const BASE_NOW = Date.parse('2026-02-01T00:00:00.000Z');

interface Fixture {
  dataDir: string;
  opened: OpenedDatabase;
  backupPath: string;
  oldEpoch: string;
}

const fixtures: Fixture[] = [];
const dirs: string[] = [];

afterEach(() => {
  for (const fixture of fixtures.splice(0)) {
    try {
      fixture.opened.sqlite.close();
    } catch {
      // already closed
    }
    rmSync(fixture.dataDir, { recursive: true, force: true });
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function runRestore(dataDir: string, backupPath: string, extraArgs: string[] = []) {
  return spawnSync(process.execPath, [SCRIPT, backupPath, ...extraArgs], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      MIGRATIONS_DIR: FULL_MIGRATIONS
    }
  });
}

async function setup(): Promise<Fixture> {
  const dataDir = tempDir('dims-restore-');
  const opened = await openInitializedDatabase({
    dataDir,
    migrationsFolder: FULL_MIGRATIONS,
    now: BASE_NOW
  });
  const state = opened.db
    .select()
    .from(serverSyncState)
    .where(eq(serverSyncState.id, 'singleton'))
    .get()!;
  mkdirSync(join(dataDir, 'backups'), { recursive: true });
  const backupPath = join(dataDir, 'backups', 'srs-20260201.db');
  await opened.sqlite.backup(backupPath);

  // Change the live DB after the backup so replacement is observable.
  opened.db
    .insert(deck)
    .values({
      id: 'live-after-backup',
      createdAt: BASE_NOW,
      updatedAt: BASE_NOW,
      deletedAt: null,
      deviceId: 'device-1',
      serverSeq: 500,
      groupName: null,
      name: 'Live',
      description: ''
    })
    .run();
  opened.sqlite.close();

  const fixture = { dataDir, opened, backupPath, oldEpoch: state.epoch };
  fixtures.push(fixture);
  return fixture;
}

function readEpoch(path: string): string {
  const db = new Database(path, { readonly: true });
  try {
    const row = db.prepare("SELECT epoch FROM server_sync_state WHERE id = 'singleton'").get() as {
      epoch: string;
    };
    return row.epoch;
  } finally {
    db.close();
  }
}

describe('restore script (G 3절, I 8절)', () => {
  it('refuses to restore while the same-host app lock PID is alive, even with --force-stale-lock', async () => {
    const fixture = await setup();
    writeFileSync(
      join(fixture.dataDir, 'app.lock'),
      JSON.stringify({ pid: process.pid, started_at: BASE_NOW, hostname: hostname() })
    );
    const result = runRestore(fixture.dataDir, fixture.backupPath);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('running');
    const forced = runRestore(fixture.dataDir, fixture.backupPath, ['--force-stale-lock']);
    expect(forced.status).not.toBe(0);
    expect(forced.stderr).toContain('running');
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(false);
    const live = new Database(join(fixture.dataDir, 'srs.db'), { readonly: true });
    try {
      expect(live.prepare('SELECT count(*) AS n FROM deck').get()).toEqual({ n: 1 });
    } finally {
      live.close();
    }
  });

  it('refuses a different-hostname lock by default and restores with --force-stale-lock', async () => {
    const fixture = await setup();
    const lockPath = join(fixture.dataDir, 'app.lock');
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        started_at: BASE_NOW,
        hostname: `${hostname()}-other-container`
      })
    );
    const refused = runRestore(fixture.dataDir, fixture.backupPath);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('another host/container');
    expect(refused.stderr).toContain('--force-stale-lock');
    expect(refused.stderr).toContain('app.lock');
    expect(refused.stderr).not.toContain('app appears to be running');
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(false);

    const forced = runRestore(fixture.dataDir, fixture.backupPath, ['--force-stale-lock']);
    expect(forced.status, forced.stderr).toBe(0);
    expect(JSON.parse(forced.stdout)).toEqual({ restored: true, epoch_changed: true });
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(true);
  });

  it('treats a legacy lock without hostname as unverifiable: refuses by default, restores with --force-stale-lock', async () => {
    const fixture = await setup();
    writeFileSync(
      join(fixture.dataDir, 'app.lock'),
      JSON.stringify({ pid: process.pid, started_at: BASE_NOW })
    );
    const refused = runRestore(fixture.dataDir, fixture.backupPath);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('another host/container');
    expect(refused.stderr).toContain('--force-stale-lock');
    expect(refused.stderr).toContain('app.lock');
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(false);

    const forced = runRestore(fixture.dataDir, fixture.backupPath, ['--force-stale-lock']);
    expect(forced.status, forced.stderr).toBe(0);
    expect(JSON.parse(forced.stdout)).toEqual({ restored: true, epoch_changed: true });
  });

  it('restores when a same-host lock has a dead PID', async () => {
    const fixture = await setup();
    // A PID that is guaranteed not to exist: spawnSync child exited already.
    const deadPid = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid!;
    writeFileSync(
      join(fixture.dataDir, 'app.lock'),
      JSON.stringify({ pid: deadPid, started_at: BASE_NOW, hostname: hostname() })
    );
    const result = runRestore(fixture.dataDir, fixture.backupPath);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ restored: true, epoch_changed: true });
  });

  it('moves the live database to .bak, replaces it and rotates epoch so old-epoch pulls get 410', async () => {
    const fixture = await setup();
    rmSync(join(fixture.dataDir, 'app.lock'), { force: true });

    const result = runRestore(fixture.dataDir, fixture.backupPath);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ restored: true, epoch_changed: true });

    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(true);
    const bak = new Database(join(fixture.dataDir, 'srs.db.bak'), { readonly: true });
    try {
      expect(bak.prepare('SELECT count(*) AS n FROM deck').get()).toEqual({ n: 1 });
    } finally {
      bak.close();
    }

    const target = join(fixture.dataDir, 'srs.db');
    const restoredEpoch = readEpoch(target);
    expect(restoredEpoch).not.toBe(fixture.oldEpoch);
    const restored = openDatabase(target);
    try {
      expect(restored.db.select({ value: count() }).from(deck).get()?.value).toBe(0);
      const ctx = {
        db: restored.db,
        now: BASE_NOW + 1_000,
        deviceId: 'device-1',
        lastBackupAt: null
      };
      let raised: unknown;
      try {
        pullSync(ctx, {
          protocol: SYNC_PROTOCOL,
          since: 1,
          counts: false,
          epoch: fixture.oldEpoch
        });
      } catch (error) {
        raised = error;
      }
      expect(isDomainError(raised)).toBe(true);
      expect(raised).toMatchObject({ code: 'gone', status: 410 });
      // A pull with the new epoch is accepted (empty rows, no device row needed for update).
      const ok = pullSync(ctx, {
        protocol: SYNC_PROTOCOL,
        since: 1,
        counts: false,
        epoch: restoredEpoch
      });
      expect(ok.epoch).toBe(restoredEpoch);
    } finally {
      restored.sqlite.close();
    }
  });

  it('validates a WAL backup without leaving -shm/-wal sidecar files or changing backup bytes', async () => {
    const fixture = await setup();
    rmSync(join(fixture.dataDir, 'app.lock'), { force: true });
    const backupsDir = dirname(fixture.backupPath);
    const originalBytes = readFileSync(fixture.backupPath);
    // The fixture backup inherits WAL mode from the live database.
    expect([originalBytes[18], originalBytes[19]]).toEqual([2, 2]);
    expect(readdirSync(backupsDir)).toEqual(['srs-20260201.db']);

    const restored = runRestore(fixture.dataDir, fixture.backupPath);
    expect(restored.status, restored.stderr).toBe(0);
    expect(JSON.parse(restored.stdout)).toEqual({ restored: true, epoch_changed: true });
    expect(readdirSync(backupsDir)).toEqual(['srs-20260201.db']);
    expect(existsSync(`${fixture.backupPath}-wal`)).toBe(false);
    expect(existsSync(`${fixture.backupPath}-shm`)).toBe(false);
    expect(readFileSync(fixture.backupPath).equals(originalBytes)).toBe(true);

    // Validation failure must also leave backups/ free of sidecar files and the backup unchanged.
    const rejectedPath = join(backupsDir, 'srs-newer.db');
    copyFileSync(fixture.backupPath, rejectedPath);
    const journal = JSON.parse(
      readFileSync(join(FULL_MIGRATIONS, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ when: number }> };
    const latest = Math.max(...journal.entries.map((entry) => entry.when));
    const newer = new Database(rejectedPath);
    try {
      newer
        .prepare('UPDATE __drizzle_migrations SET created_at = ? WHERE created_at = ?')
        .run(latest + 1, latest);
    } finally {
      newer.close();
    }
    for (const suffix of ['-wal', '-shm']) {
      rmSync(`${rejectedPath}${suffix}`, { force: true });
    }
    const rejectedBytes = readFileSync(rejectedPath);
    const rejected = runRestore(fixture.dataDir, rejectedPath);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain('backup migration version is unknown or incompatible');
    expect(readdirSync(backupsDir).sort()).toEqual(['srs-20260201.db', 'srs-newer.db']);
    expect(existsSync(`${rejectedPath}-wal`)).toBe(false);
    expect(existsSync(`${rejectedPath}-shm`)).toBe(false);
    expect(readFileSync(rejectedPath).equals(rejectedBytes)).toBe(true);
  });

  it('rejects an invalid SQLite file and a newer/unknown migration version without touching the target', async () => {
    const fixture = await setup();
    rmSync(join(fixture.dataDir, 'app.lock'), { force: true });
    const badPath = join(fixture.dataDir, 'not-sqlite.db');
    writeFileSync(badPath, 'this is not sqlite');
    const bad = runRestore(fixture.dataDir, badPath);
    expect(bad.status).not.toBe(0);
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(false);
    expect(readEpoch(join(fixture.dataDir, 'srs.db'))).toBe(fixture.oldEpoch);

    const journal = JSON.parse(
      readFileSync(join(FULL_MIGRATIONS, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ when: number }> };
    const latest = Math.max(...journal.entries.map((entry) => entry.when));
    const newerPath = join(fixture.dataDir, 'newer-backup.db');
    copyFileSync(fixture.backupPath, newerPath);
    const newer = new Database(newerPath);
    try {
      newer
        .prepare('UPDATE __drizzle_migrations SET created_at = ? WHERE created_at = ?')
        .run(latest + 1, latest);
    } finally {
      newer.close();
    }
    const rejected = runRestore(fixture.dataDir, newerPath);
    expect(rejected.status).not.toBe(0);
    expect(existsSync(join(fixture.dataDir, 'srs.db.bak'))).toBe(false);
    expect(readEpoch(join(fixture.dataDir, 'srs.db'))).toBe(fixture.oldEpoch);
  });
});
