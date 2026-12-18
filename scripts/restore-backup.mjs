import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs';
import { hostname as currentHostname, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FORCE_STALE_LOCK_FLAG = '--force-stale-lock';

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function checkAppStopped(dataDir, { forceStaleLock = false } = {}) {
  const lockPath = join(dataDir, 'app.lock');
  if (!existsSync(lockPath)) return;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    throw new Error('app.lock is unreadable; stop the app and remove the stale lock (app.lock)');
  }
  if (typeof parsed?.pid !== 'number' || !Number.isSafeInteger(parsed.pid) || parsed.pid <= 0) {
    throw new Error('app.lock is invalid; stop the app and remove the stale lock (app.lock)');
  }

  const lockHostname =
    typeof parsed.hostname === 'string' && parsed.hostname.length > 0 ? parsed.hostname : null;
  const host = currentHostname();

  if (lockHostname === host) {
    if (pidAlive(parsed.pid)) {
      throw new Error(`app appears to be running (pid ${parsed.pid}); stop it before restoring`);
    }
    // Same host and dead process: stale lock, safe to continue.
    return;
  }

  // A lock from another host/container (or a legacy lock without a hostname)
  // cannot be verified with this process table: pid 1 is always this
  // container's own init process.
  if (forceStaleLock) return;

  const origin = lockHostname === null ? 'unknown hostname' : `hostname ${lockHostname}`;
  throw new Error(
    `app.lock was created on another host/container (${origin}; this host is ${host}); ` +
      'confirm the app is stopped, then rerun with --force-stale-lock or remove app.lock ' +
      `(${lockPath}) and try again`
  );
}

function validateBackup(backupPath, migrationsDir) {
  if (!existsSync(backupPath)) {
    throw new Error('backup file does not exist');
  }
  const journalPath = join(migrationsDir, 'meta', '_journal.json');
  if (!existsSync(journalPath)) {
    throw new Error('migration journal is missing');
  }
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  const known = new Set(
    (journal.entries ?? []).map((entry) => entry.when).filter((value) => typeof value === 'number')
  );
  if (known.size === 0) throw new Error('migration journal is empty');
  const latest = Math.max(...known);

  // Backups are WAL-mode databases, so opening one in place (even readonly) creates
  // -shm/-wal sidecar files next to it. Validate a temporary copy instead and leave
  // the backup directory and the backup file bytes untouched.
  const tempDir = mkdtempSync(join(tmpdir(), 'dims-restore-validate-'));
  try {
    const candidatePath = join(tempDir, 'backup.db');
    copyFileSync(backupPath, candidatePath);

    let db;
    try {
      db = new Database(candidatePath, { readonly: true, fileMustExist: true });
    } catch {
      throw new Error('backup file is not a valid SQLite database');
    }
    try {
      const checks = db.prepare('PRAGMA quick_check').all();
      const firstValue = checks.length > 0 ? Object.values(checks[0])[0] : undefined;
      if (checks.length !== 1 || firstValue !== 'ok') {
        throw new Error('backup failed SQLite quick_check');
      }

      const tables = new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => row.name)
      );
      for (const required of ['__drizzle_migrations', 'server_sync_state', 'settings']) {
        if (!tables.has(required)) {
          throw new Error(`backup is missing required table: ${required}`);
        }
      }

      const migrationRow = db
        .prepare('SELECT max(created_at) AS last FROM __drizzle_migrations')
        .get();
      const applied = migrationRow?.last;
      if (typeof applied !== 'number' || !known.has(applied)) {
        throw new Error('backup migration version is unknown or incompatible');
      }
      if (applied > latest) {
        throw new Error('backup is from a newer schema than this app');
      }

      const state = db
        .prepare("SELECT id, epoch FROM server_sync_state WHERE id = 'singleton'")
        .get();
      if (!state || typeof state.epoch !== 'string') {
        throw new Error('backup is missing server_sync_state');
      }
      return { oldEpoch: state.epoch };
    } finally {
      db.close();
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function moveOldDatabase(target) {
  const moves = [
    [target, `${target}.bak`],
    [`${target}-wal`, `${target}.bak-wal`],
    [`${target}-shm`, `${target}.bak-shm`]
  ];
  for (const [from, to] of moves) {
    if (!existsSync(from)) continue;
    rmSync(to, { force: true });
    renameSync(from, to);
  }
}

export function restoreBackup({
  backupPath,
  dataDir = process.env.DATA_DIR || '/data',
  migrationsDir = process.env.MIGRATIONS_DIR || resolve(SCRIPT_DIR, '..', 'drizzle'),
  forceStaleLock = false
}) {
  const resolvedBackup = resolve(backupPath);
  const resolvedDataDir = resolve(dataDir);
  const target = join(resolvedDataDir, 'srs.db');
  if (resolvedBackup === target) {
    throw new Error('backup file must not be the live database');
  }

  checkAppStopped(resolvedDataDir, { forceStaleLock });
  const { oldEpoch } = validateBackup(resolvedBackup, migrationsDir);
  mkdirSync(resolvedDataDir, { recursive: true });

  const temp = join(resolvedDataDir, `.srs.db.restore-tmp-${process.pid}-${Date.now()}`);
  const cleanupTemp = () => {
    for (const suffix of ['', '-wal', '-shm']) {
      rmSync(`${temp}${suffix}`, { force: true });
    }
  };

  try {
    copyFileSync(resolvedBackup, temp);
    const tempDb = new Database(temp);
    try {
      tempDb.pragma('journal_mode = DELETE');
      let newEpoch = randomUUID();
      while (newEpoch === oldEpoch) newEpoch = randomUUID();
      const updated = tempDb
        .prepare("UPDATE server_sync_state SET epoch = ? WHERE id = 'singleton'")
        .run(newEpoch);
      if (updated.changes !== 1) {
        throw new Error('failed to rotate server epoch');
      }
    } finally {
      tempDb.close();
    }
    for (const suffix of ['-wal', '-shm']) {
      rmSync(`${temp}${suffix}`, { force: true });
    }

    moveOldDatabase(target);
    renameSync(temp, target);
  } catch (error) {
    cleanupTemp();
    throw error;
  }

  return { restored: true, epoch_changed: true };
}

const isDirect =
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirect) {
  const args = process.argv.slice(2);
  let forceStaleLock = false;
  const positional = [];
  let unknownOption = null;
  for (const arg of args) {
    if (arg === FORCE_STALE_LOCK_FLAG) {
      forceStaleLock = true;
    } else if (arg.startsWith('--')) {
      unknownOption = arg;
    } else {
      positional.push(arg);
    }
  }
  const backupPath = positional[0];
  if (unknownOption !== null) {
    console.error(`unknown option: ${unknownOption}`);
    console.error('usage: node scripts/restore-backup.mjs <backup-file> [--force-stale-lock]');
    process.exit(1);
  }
  if (!backupPath || positional.length > 1) {
    console.error('usage: node scripts/restore-backup.mjs <backup-file> [--force-stale-lock]');
    process.exit(1);
  }
  try {
    const result = restoreBackup({ backupPath, forceStaleLock });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'restore failed');
    process.exit(1);
  }
}
