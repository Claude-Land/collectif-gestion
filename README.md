# NOCTRA — espace du collectif

Outil interne du collectif NOCTRA : événements, programmation, tâches, calendrier, idées, réseau (artistes, lieux, prestataires, partenaires), finances, communication, documents et équipe.

Une seule application Node.js (interface React + API Express) avec une base SQLite locale. Aucun service externe.

**Mise en ligne sur un serveur : voir [DEPLOIEMENT.md](DEPLOIEMENT.md).**

## Essayer en local

Node.js 22 LTS recommandé.

```bash
npm ci
npm run build
DEMO_MODE=1 DATA_DIR=./data-demo npm start
```

Puis http://localhost:3001. Comptes d’exemple : `julien@noctra.test`, `marine@noctra.test`, etc., mot de passe `Noctra123!`. Les prénoms et responsabilités sont réels, **tout le reste est inventé** (fiches, dates, montants, tâches).

## Règles d’accès

- Tout membre actif peut tout faire.
- Restent personnels : mot de passe, adresse de connexion, messagerie privée, notifications, commentaires (seul l’auteur peut réécrire le sien).
- Les responsabilités (et les « appuis ») indiquent qui s’occupe de quoi. Elles ne bloquent rien.
- Aucune sauvegarde n’est téléchargeable depuis l’application : elle contiendrait les messages privés et les empreintes de mots de passe.

## Commandes d’administration

Elles s’exécutent sur le serveur, avec le même `DATA_DIR` que l’application.

| Commande | Effet |
| --- | --- |
| `npm run members -- noctra-membres.json` | Crée les comptes listés qui ont une adresse e-mail |
| `npm run reset-password -- adresse@exemple.ch` | Génère un mot de passe provisoire |
| `npm run backup` | Sauvegarde immédiate (base + fichiers) |
| `npm run restore -- fichier.zip` | Restaure une sauvegarde (**application arrêtée**) |

Une sauvegarde automatique est faite chaque jour dans `DATA_DIR/backups` (14 conservées, variable `BACKUP_KEEP`).

## Développement

```bash
npm run dev        # interface sur :5173, API sur :3001
npm test
npm run typecheck
```

- `server/routes/` : API ; `server/schema.ts` : migrations (ajouter une version, ne jamais modifier les précédentes).
- `shared/` : règles de validation et listes (catégories, statuts…) communes à l’interface et au serveur.
- `src/pages/`, `src/components/` : interface. `FormModal` sert à tous les nouveaux formulaires.
- `src/styles-theme.css` : couleurs (noir, or, bleu clair), police Archivo et composants. Chargé en dernier.
- `src/assets/3d/` : visuels 3D laqués. Leurs scènes sont dans `design/3d/` et se rendent avec le moteur du skill « laque 3D » (`node umami3d.mjs design/3d/soiree.mjs x sortie.png 2400 1320`).

## Reprise d’une ancienne base

Au premier démarrage, les anciens lieux, prestataires et contacts sont copiés dans le Réseau (catégorie « Lieu », « Prestataire » ou « Autre contact »). Les tables d’origine et les rôles sont conservés mais ne servent plus. Les doublons éventuels sont à fusionner à la main. Faites une sauvegarde avant.

## Pas encore fait

- Aucun e-mail n’est envoyé : les notifications restent dans l’application.
- Pas de synchronisation avec les réseaux sociaux ni avec un agenda externe : le calendrier de publication est un suivi.
