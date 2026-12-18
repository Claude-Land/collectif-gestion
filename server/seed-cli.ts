import { openDatabase } from './db';
import { ensureSeeded } from './seed';

async function main() {
  openDatabase();
  const result = await ensureSeeded();
  console.log(result.created ? 'Base initialisée (statuts et premier compte).' : 'Base déjà initialisée : rien à faire.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
