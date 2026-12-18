# Collectif — espace de gestion

Application web de gestion pour un collectif événementiel : événements, tâches, communication, ressources, finances, membres et rôles, tableau de bord, journal d’activité, sauvegarde et restauration.

En mode production, l’interface (React) et l’API (Express) tournent dans un seul processus Node.js et utilisent une base SQLite locale. Aucun service externe n’est nécessaire.

## Prérequis

- **Node.js 22 LTS** (recommandé). Versions prises en charge : Node.js 20, 22, 23, 24, 25 ou 26 (Node.js 21 n’est pas pris en charge par `better-sqlite3`).
- **npm**, fourni avec Node.js.
- Un dossier `data/` inscriptible (créé automatiquement au lancement) pour la base SQLite, les fichiers téléversés et les sauvegardes.
- Les ports **3001** (application en mode production, API en développement) et **5173** (interface en développement), libres.
- Un système Linux, macOS ou Windows.

> Si l’installation de `better-sqlite3` échoue (aucun binaire précompilé pour votre système), installez les outils de compilation : Python 3, `make` et un compilateur C++ (`g++` ou les Build Tools Visual Studio).

## Installation

Depuis le dossier qui contient l’archive :

```bash
unzip collectif-gestion.zip -d collectif-gestion
cd collectif-gestion
npm ci
npm run build
```

Sous Windows, décompressez l’archive avec l’Explorateur ou PowerShell (`Expand-Archive -Path collectif-gestion.zip -DestinationPath collectif-gestion`), puis lancez `npm ci` et `npm run build` dans le dossier obtenu.

- `npm ci` installe les dépendances exactes de `package-lock.json`.
- `npm run build` compile l’interface dans `dist/client` et le serveur dans `dist/server/index.js`.

## Lancement

### Mode démonstration (recommandé pour découvrir l’application)

```bash
DEMO_MODE=1 npm start
```

Ouvrez ensuite **http://localhost:3001**.

Au premier démarrage sur une base vide, l’application crée un jeu complet de données d’exemple : 7 comptes, 4 rôles, 5 événements (dont 1 archivé), 23 tâches, des ressources et réservations, des budgets, dépenses et recettes, des annonces, des messages et des notifications. Quatre comptes de démonstration sont aussi proposés en un clic sur la page de connexion.

Pour repartir d’une base de démonstration neuve : arrêtez le serveur (`Ctrl+C`), supprimez le dossier `data/`, puis relancez la commande.

> **Windows PowerShell :** `$env:DEMO_MODE="1"; npm start`  
> **Windows (invite de commandes) :** `set DEMO_MODE=1` puis `npm start` sur la ligne suivante.

### Mode production (sans données de démonstration)

Sur une base vide, définissez le compte administrateur initial :

```bash
ADMIN_EMAIL=admin@exemple.fr ADMIN_PASSWORD='mot-de-passe-solide' npm start
```

- Sans `ADMIN_PASSWORD`, un mot de passe aléatoire est généré et affiché une seule fois dans la console au premier démarrage.
- Sans `DEMO_MODE=1`, seuls les rôles, les statuts de tâche par défaut et ce premier administrateur sont créés.
- Ne laissez pas `DEMO_MODE=1` en production.
- Derrière HTTPS, ajoutez `COOKIE_SECURE=1` pour que le cookie de session soit marqué `Secure`.

### Mode développement

```bash
npm run dev
```

- Interface : **http://localhost:5173** (Vite, avec rechargement automatique).
- API : **http://localhost:3001** (les appels `/api` de l’interface sont redirigés vers l’API).

La variable `DEMO_MODE=1` s’applique aussi au démarrage en développement : `DEMO_MODE=1 npm run dev`.

Les commandes avec une variable en préfixe (`DEMO_MODE=1 npm start`, `npm run dev`) utilisent la syntaxe Linux/macOS. Sous Windows PowerShell, lancez le développement dans deux terminaux :

```powershell
# Terminal 1 — API
$env:PORT="3001"; $env:DEMO_MODE="1"; npx tsx watch server/index.ts

# Terminal 2 — interface
npx vite --host 0.0.0.0 --port 5173
```

## Comptes de démonstration

Ces comptes n’existent que si la base a été initialisée avec `DEMO_MODE=1` (ou `npm run seed:demo` sur une base vide).

| Rôle | Nom | E-mail | Mot de passe |
| --- | --- | --- | --- |
| Administrateur | Camille Laurent | `admin@collectif.test` | `Admin123!` |
| Responsable | Sofia Benali | `responsable@collectif.test` | `Demo123!` |
| Responsable | Nadia Hamon | `nadia@collectif.test` | `Demo123!` |
| Membre | Thomas Moreau | `membre@collectif.test` | `Demo123!` |
| Membre | Lina Dubois | `lina@collectif.test` | `Demo123!` |
| Membre + Responsable | Marc Petit | `marc@collectif.test` | `Demo123!` |
| Collaborateur externe | Inès Roux | `externe@collectif.test` | `Demo123!` |

Quatre comptes de démonstration — Camille (Administrateur), Sofia (Responsable), Thomas (Membre) et Inès (Collaboratrice externe) — sont aussi proposés en un clic sur la page de connexion quand `DEMO_MODE=1` est actif.

Différences d’accès principales :

- **Administrateur** : accès complet, y compris la gestion des membres et des rôles, le journal d’activité et la sauvegarde/restauration.
- **Responsable** : pilote les événements, tâches, ressources, finances et la communication, sans administrer les membres, les rôles ni les sauvegardes.
- **Membre** : participe aux événements et aux tâches, réserve du matériel, consulte les finances.
- **Collaborateur externe** : voit uniquement les événements et les tâches qui lui sont confiés.

Les rôles personnalisés et les permissions des rôles non-administrateur peuvent être modifiés dans l’application par un administrateur. Le rôle Administrateur système conserve toujours toutes ses permissions et ne peut pas être supprimé.

## Configuration

Les variables suivantes sont lues dans l’environnement du processus. Le fichier `.env.example` les récapitule, mais **il n’est pas chargé automatiquement** : définissez-les dans votre terminal, votre script de lancement ou votre gestionnaire de processus.

| Variable | Valeur par défaut | Rôle |
| --- | --- | --- |
| `PORT` | `3001` | Port HTTP de l’application (interface + API). |
| `DEMO_MODE` | `0` | `1` active le jeu de démonstration et les comptes de test. À laisser à `0` en production. |
| `ADMIN_EMAIL` | `admin@collectif.local` | E-mail du premier administrateur (base vide, hors mode démo). |
| `ADMIN_PASSWORD` | vide | Mot de passe du premier administrateur. S’il est vide, un mot de passe est généré et affiché dans la console. |
| `DATA_DIR` | `./data` | Dossier de la base SQLite, des fichiers téléversés et des sauvegardes. |
| `COOKIE_SECURE` | `0` (`1` si `NODE_ENV=production`) | `1` pour marquer le cookie de session `Secure` (obligatoire derrière HTTPS). |
| `MAX_UPLOAD_MB` | `25` | Taille maximale d’un fichier téléversé, en Mo. |

Exemple :

```bash
PORT=8080 DATA_DIR=/var/lib/collectif COOKIE_SECURE=1 npm start
```

## Données, sauvegarde et restauration

- `data/collectif.sqlite` : base SQLite (mode WAL).
- `data/uploads/` : fichiers téléversés (documents, pièces jointes).
- `data/backups/` : sauvegardes créées par l’application.

Un administrateur peut télécharger une sauvegarde complète (archive ZIP contenant la base, les fichiers et un manifeste) et la restaurer depuis la page d’administration de l’application. La restauration valide l’archive, sauvegarde la base courante avant remplacement, puis applique la sauvegarde.

## Commandes utiles

| Commande | Effet |
| --- | --- |
| `npm run dev` | Démarre l’API et l’interface en développement. |
| `npm run build` | Compile l’interface et le serveur pour la production. |
| `npm start` | Démarre le serveur compilé (après `npm run build`). |
| `npm test` | Lance les tests d’intégration de l’API (Vitest + Supertest, base temporaire). |
| `npm run typecheck` | Vérifie les types TypeScript du client et du serveur. |
| `npm run seed:demo` | Initialise une base vide avec les données de démonstration. |
| `npm run seed:admin` | Initialise une base vide avec les rôles, les statuts et le premier administrateur. |

`npm run seed:demo` et `npm run seed:admin` n’insèrent rien si la base contient déjà des utilisateurs.

`npm run seed:demo` utilise une variable en préfixe, valable sous Linux et macOS. Sous Windows PowerShell : `$env:DEMO_MODE="1"; npx tsx server/seed-cli.ts`. Sous l’invite de commandes : `set DEMO_MODE=1` puis `npx tsx server/seed-cli.ts`. `npm run seed:admin` fonctionne partout.

## Structure du projet

```text
collectif-gestion/
├── src/             Interface React 19 + TypeScript (pages, composants, styles)
├── server/          API Express, schéma SQLite, authentification, seed, sauvegarde
├── shared/          Schémas de validation et catalogue de permissions partagés
├── tests/           Tests d’intégration de l’API
├── docs/            Documentation d’architecture
├── data/            Créé au lancement : base, fichiers, sauvegardes (non versionné)
├── dist/            Créé par npm run build (non versionné)
├── .env.example     Référence des variables d’environnement
├── package.json     Scripts et dépendances
└── README.md        Ce fichier
```

## Documentation

- `docs/ARCHITECTURE.md` : vue d’ensemble, modèle de données, modules, sécurité et exploitation.
- Point de santé de l’API : `GET /api/health`.
