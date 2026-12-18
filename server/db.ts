import Database from 'better-sqlite3';
import { ensureDataDirs, getConfig } from './config';
import { MIGRATIONS } from './schema';

let db: Database.Database | null = null;

function runMigrations(instance: Database.Database): void {
  const current = instance.pragma('user_version', { simple: true }) as number;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    const apply = instance.transaction(() => {
      instance.exec(migration.sql);
      instance.pragma(`user_version = ${migration.version}`);
    });
    apply();
  }
}

export function openDatabase(): Database.Database {
  if (db) return db;
  const config = ensureDataDirs();
  const instance = new Database(config.dbPath);
  instance.pragma('journal_mode = WAL');
  instance.pragma('foreign_keys = ON');
  instance.pragma('busy_timeout = 5000');
  instance.pragma('synchronous = NORMAL');
  runMigrations(instance);
  db = instance;
  return instance;
}

export function getDb(): Database.Database {
  return db ?? openDatabase();
}

export function closeDatabase(): void {
  if (!db) return;
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // La base peut déjà être fermée par une restauration.
  }
  db.close();
  db = null;
}

export function reopenDatabase(): Database.Database {
  closeDatabase();
  return openDatabase();
}

export function isDatabaseOpen(): boolean {
  return db !== null && db.open;
}

export function getConfigPaths() {
  return getConfig();
}
