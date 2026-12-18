import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import { buildBackupZip, restoreBackupZip } from './backup';
import { ensureDataDirs } from './config';
import { getDb, openDatabase } from './db';
import { userCreateSchema } from '../shared/schemas';
import { ensureSeeded } from './seed';

const tempPassword = () => crypto.randomBytes(9).toString('base64url');

export async function writeBackup(prefix: string): Promise<string> {
  const config = ensureDataDirs();
  const file = path.join(config.backupsDir, `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`);
  fs.writeFileSync(file, await buildBackupZip());
  return file;
}

async function resetPassword(email: string): Promise<void> {
  const db = getDb();
  const user = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email) as { id: number } | undefined;
  if (!user) throw new Error(`Aucun compte avec l’adresse ${email}.`);
  const password = tempPassword();
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?').run(await hashPassword(password), new Date().toISOString(), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  console.log(`Nouveau mot de passe temporaire pour ${email} : ${password}`);
}

/** Crée les comptes listés dans un fichier JSON. Les membres sans e-mail ou déjà présents sont ignorés. */
async function importMembers(file: string): Promise<void> {
  const db = getDb();
  const { members } = JSON.parse(fs.readFileSync(file, 'utf8')) as { members: any[] };
  for (const raw of members) {
    if (!raw.email) {
      console.log(`- ${raw.firstName} : ignoré, adresse e-mail manquante.`);
      continue;
    }
    const existing = db.prepare('SELECT id, title FROM users WHERE email = ? COLLATE NOCASE').get(raw.email) as { id: number; title: string | null } | undefined;
    if (existing) {
      // Compte déjà là (par exemple le premier compte créé au démarrage) : on complète seulement ce qui manque.
      const hasResp = db.prepare('SELECT 1 FROM responsibilities WHERE user_id = ?').get(existing.id);
      if (!existing.title && raw.title) db.prepare('UPDATE users SET title = ?, updated_at = ? WHERE id = ?').run(raw.title, new Date().toISOString(), existing.id);
      if (!hasResp)
        (raw.responsibilities || []).forEach((r: { label: string; isSupport?: boolean }, position: number) =>
          db.prepare('INSERT OR IGNORE INTO responsibilities (user_id, label, is_support, position) VALUES (?, ?, ?, ?)').run(existing.id, r.label, r.isSupport ? 1 : 0, position),
        );
      console.log(`- ${raw.firstName} : compte déjà présent, profil complété si besoin.`);
      continue;
    }
    const password = tempPassword();
    const data = userCreateSchema.parse({ ...raw, password: `${password}Aa1` });
    const now = new Date().toISOString();
    const id = Number(
      db
        .prepare(
          `INSERT INTO users (email, password_hash, first_name, last_name, title, status, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
        )
        .run(data.email.toLowerCase(), await hashPassword(data.password), data.firstName, data.lastName, data.title, now, now).lastInsertRowid,
    );
    data.responsibilities.forEach((r, position) =>
      db.prepare('INSERT OR IGNORE INTO responsibilities (user_id, label, is_support, position) VALUES (?, ?, ?, ?)').run(id, r.label, r.isSupport ? 1 : 0, position),
    );
    console.log(`- ${data.firstName} <${data.email}> : mot de passe temporaire ${data.password}`);
  }
}

async function main() {
  const [command, argument] = process.argv.slice(2);
  openDatabase();
  if (command === 'backup') console.log(`Sauvegarde écrite : ${await writeBackup('manuelle')}`);
  else if (command === 'restore' && argument) {
    const { safetyBackup } = await restoreBackupZip(fs.readFileSync(argument));
    console.log(`Restauration terminée. État précédent conservé dans ${safetyBackup}.`);
  } else if (command === 'reset-password' && argument) await resetPassword(argument);
  else if (command === 'members' && argument) {
    await ensureSeeded();
    await importMembers(argument);
  } else throw new Error('Usage : backup | restore <fichier.zip> | reset-password <email> | members <fichier.json>');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
