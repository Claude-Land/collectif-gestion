import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ensureDataDirs, getConfig } from './config';
import { closeDatabase, getDb, openDatabase } from './db';
import { AppError, badRequest, nowIso } from './utils';

const REQUIRED_TABLES = [
  'users',
  'roles',
  'role_permissions',
  'user_roles',
  'sessions',
  'events',
  'event_team',
  'event_phases',
  'tasks',
  'task_statuses',
  'task_assignees',
  'subtasks',
  'task_dependencies',
  'comments',
  'notifications',
  'conversations',
  'messages',
  'resources',
  'reservations',
  'budget_items',
  'finance_entries',
  'files',
  'attachments',
  'library_documents',
  'activity_logs',
];

function listUploadFiles(uploadsDir: string): { relative: string; absolute: string }[] {
  if (!fs.existsSync(uploadsDir)) return [];
  const result: { relative: string; absolute: string }[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(absolute, relative);
      else if (entry.isFile()) result.push({ relative, absolute });
    }
  };
  walk(uploadsDir, '');
  return result;
}

export async function buildBackupZip(): Promise<Buffer> {
  const config = ensureDataDirs();
  const db = getDb();
  const snapshotPath = path.join(config.tmpDir, `snapshot-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
  const files: Record<string, Uint8Array> = {};
  try {
    await db.backup(snapshotPath);
    const dbBytes = fs.readFileSync(snapshotPath);
    files['database.sqlite'] = new Uint8Array(dbBytes);
  } finally {
    try {
      fs.rmSync(snapshotPath, { force: true });
    } catch {
      // ignore
    }
  }
  for (const file of listUploadFiles(config.uploadsDir)) {
    files[`uploads/${file.relative}`] = new Uint8Array(fs.readFileSync(file.absolute));
  }
  const manifest = {
    application: 'collectif-gestion',
    formatVersion: 1,
    createdAt: nowIso(),
    uploadCount: Object.keys(files).filter((k) => k.startsWith('uploads/')).length,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  const zipped = zipSync(files, { level: 6 });
  return Buffer.from(zipped);
}

function validateDatabaseFile(filePath: string): void {
  let candidate: Database.Database | null = null;
  try {
    candidate = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = candidate.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw badRequest('La base de données contenue dans l’archive est corrompue.');
    const tables = new Set(
      (candidate.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
        (t) => t.name,
      ),
    );
    for (const table of REQUIRED_TABLES) {
      if (!tables.has(table)) throw badRequest(`L’archive ne contient pas une base valide (table « ${table} » manquante).`);
    }
    const fk = candidate.pragma('foreign_key_check') as unknown[];
    if (fk.length > 0) throw badRequest('La base de données de l’archive présente des incohérences relationnelles.');
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badRequest('Impossible de lire la base de données de l’archive.');
  } finally {
    candidate?.close();
  }
}

export async function restoreBackupZip(buffer: Buffer): Promise<{ safetyBackup: string }> {
  if (!buffer || buffer.length < 100) throw badRequest('Fichier de sauvegarde vide ou invalide.');
  const config = ensureDataDirs();
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(buffer));
  } catch {
    throw badRequest('L’archive ZIP est illisible. Téléversez une sauvegarde générée par l’application.');
  }
  const manifestEntry = entries['manifest.json'];
  const dbEntry = entries['database.sqlite'];
  if (!manifestEntry || !dbEntry) {
    throw badRequest('Cette archive n’est pas une sauvegarde valide du collectif.');
  }
  let manifest: { application?: string; formatVersion?: number };
  try {
    manifest = JSON.parse(strFromU8(manifestEntry));
  } catch {
    throw badRequest('Le manifeste de la sauvegarde est invalide.');
  }
  if (manifest.application !== 'collectif-gestion' || manifest.formatVersion !== 1) {
    throw badRequest('Version de sauvegarde non prise en charge.');
  }

  const uploadEntries: { name: string; data: Uint8Array }[] = [];
  for (const [name, data] of Object.entries(entries)) {
    if (name === 'manifest.json' || name === 'database.sqlite') continue;
    if (!name.startsWith('uploads/')) {
      throw badRequest(`Contenu inattendu dans l’archive : ${name}`);
    }
    const fileName = name.slice('uploads/'.length);
    if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..') || path.isAbsolute(fileName)) {
      throw badRequest('L’archive contient un chemin de fichier interdit.');
    }
    uploadEntries.push({ name: fileName, data });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const candidatePath = path.join(config.tmpDir, `restore-candidate-${stamp}.sqlite`);
  const stagedUploadsDir = path.join(config.tmpDir, `restore-uploads-${stamp}`);
  try {
    fs.writeFileSync(candidatePath, Buffer.from(dbEntry));
    validateDatabaseFile(candidatePath);

    // Sauvegarde de sécurité complète avant remplacement.
    const safetyName = `pre-restore-${stamp}.zip`;
    const safetyBytes = await buildBackupZip();
    fs.writeFileSync(path.join(config.backupsDir, safetyName), safetyBytes);

    fs.mkdirSync(stagedUploadsDir, { recursive: true });
    for (const file of uploadEntries) {
      fs.writeFileSync(path.join(stagedUploadsDir, file.name), Buffer.from(file.data));
    }

    closeDatabase();
    try {
      // Remplace les fichiers téléversés.
      fs.rmSync(config.uploadsDir, { recursive: true, force: true });
      fs.mkdirSync(config.uploadsDir, { recursive: true });
      for (const file of uploadEntries) {
        fs.copyFileSync(path.join(stagedUploadsDir, file.name), path.join(config.uploadsDir, file.name));
      }
      // Remplace la base et supprime les journaux WAL/SHM de l'ancienne base.
      for (const suffix of ['-wal', '-shm']) {
        fs.rmSync(`${config.dbPath}${suffix}`, { force: true });
      }
      fs.copyFileSync(candidatePath, config.dbPath);
    } finally {
      openDatabase();
    }
    return { safetyBackup: safetyName };
  } finally {
    fs.rmSync(candidatePath, { force: true });
    fs.rmSync(stagedUploadsDir, { recursive: true, force: true });
  }
}
