import { createApp } from './app';
import { getConfig } from './config';
import { openDatabase } from './db';
import { ensureSeeded } from './seed';

async function main() {
  const config = getConfig();
  openDatabase();
  await ensureSeeded();
  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[collectif] Serveur prêt sur http://0.0.0.0:${config.port} (${config.nodeEnv}, démo=${config.demoMode ? 'oui' : 'non'})`);
  });
  const shutdown = (signal: string) => {
    console.log(`[collectif] Arrêt reçu (${signal})…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('[collectif] Échec du démarrage :', error);
  process.exit(1);
});
