import fs from 'node:fs';
import path from 'node:path';
import { buildBackupZip } from './backup';
import { ensureDataDirs } from './config';

const PREFIX = 'auto-';
const DAY = 24 * 3600 * 1000;
const KEEP = Number(process.env.BACKUP_KEEP || 14);

async function backupIfDue(): Promise<void> {
  const config = ensureDataDirs();
  const existing = fs.readdirSync(config.backupsDir).filter((n) => n.startsWith(PREFIX) && n.endsWith('.zip')).sort();
  const last = existing.at(-1);
  if (last && Date.now() - fs.statSync(path.join(config.backupsDir, last)).mtimeMs < DAY - 60_000) return;
  const name = `${PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
  fs.writeFileSync(path.join(config.backupsDir, name), await buildBackupZip());
  for (const old of [...existing, name].slice(0, -KEEP)) fs.rmSync(path.join(config.backupsDir, old), { force: true });
  console.log(`[noctra] Sauvegarde automatique : ${name}`);
}

/** Une sauvegarde complète par jour, les KEEP dernières sont conservées. */
export function startAutoBackup(): void {
  const run = () => backupIfDue().catch((error) => console.error('[noctra] Sauvegarde automatique impossible :', error));
  void run();
  setInterval(run, 3600 * 1000).unref();
}
