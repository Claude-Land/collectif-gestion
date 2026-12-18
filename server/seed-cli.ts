import { openDatabase } from './db';
import { getConfig } from './config';
import { ensureSeeded } from './seed';

async function main() {
  const config = getConfig();
  openDatabase();
  if (!config.demoMode) {
    process.env.DEMO_MODE = '0';
  }
  await ensureSeeded();
  console.log(config.demoMode ? 'Base initialisée avec les données de démonstration.' : 'Base initialisée (rôles, statuts et compte administrateur).');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
