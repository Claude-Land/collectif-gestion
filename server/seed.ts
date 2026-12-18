import crypto from 'node:crypto';
import { hashPassword } from './auth';
import { ensureDataDirs } from './config';
import { getDb } from './db';
import { DEFAULT_TASK_STATUSES } from '../shared/permissions';

type SeedResult = { created: boolean; adminEmail?: string; generatedPassword?: string };

function ensureStatuses(now: string): number[] {
  const db = getDb();
  return DEFAULT_TASK_STATUSES.map((status) => {
    const existing = db.prepare('SELECT id FROM task_statuses WHERE name = ? COLLATE NOCASE').get(status.name) as { id: number } | undefined;
    if (existing) return existing.id;
    const result = db
      .prepare('INSERT INTO task_statuses (name, color, position, is_done, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(status.name, status.color, status.position, status.isDone ? 1 : 0, status.position === 0 ? 1 : 0, now, now);
    return Number(result.lastInsertRowid);
  });
}

export async function ensureSeeded(): Promise<SeedResult> {
  const db = getDb();
  ensureDataDirs();
  const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (userCount > 0) return { created: false };

  // Installation réelle : un premier compte, les autres sont ajoutés depuis la page Équipe
  // (ou avec « npm run members -- fichier.json »).
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@noctra.local').toLowerCase();
  const provided = process.env.ADMIN_PASSWORD;
  const generatedPassword = provided ? undefined : crypto.randomBytes(12).toString('base64url');
  const hash = await hashPassword(provided || generatedPassword!);
  const now = new Date().toISOString();
  db.transaction(() => {
    ensureStatuses(now);
    db.prepare(
      `INSERT INTO users (email, password_hash, first_name, last_name, status, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, '', 'active', ?, ?, ?)`,
    ).run(adminEmail, hash, process.env.ADMIN_FIRST_NAME || 'Admin', provided ? 0 : 1, now, now);
  })();
  console.log(`[noctra] Premier compte créé : ${adminEmail}`);
  if (generatedPassword) console.log(`[noctra] Mot de passe initial (à changer à la première connexion) : ${generatedPassword}`);
  return { created: true, adminEmail, generatedPassword };
}
