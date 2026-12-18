import { createApp } from './app';
import { getConfig } from './config';
import { openDatabase } from './db';
import { ensureSeeded } from './seed';
import { startAutoBackup } from './auto-backup';

async function main() {
  const config = getConfig();
  openDatabase();
  await ensureSeeded();
  if (!config.demoMode) startAutoBackup();
  const app = createApp();
  const server = app.listen(config.port, process.env.HOST || '0.0.0.0', () => {
    console.log(`[noctra] Serveur prêt sur http://${process.env.HOST || '0.0.0.0'}:${config.port} (${config.nodeEnv}, démo=${config.demoMode ? 'oui' : 'non'})`);
  });
  const shutdown = (signal: string) => {
    console.log(`[noctra] Arrêt reçu (${signal})…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('[noctra] Échec du démarrage :', error);
  process.exit(1);
});
