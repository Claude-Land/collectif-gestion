# Mise en ligne de NØCTRA : consignes pour Claude Code

Application interne du collectif NØCTRA (React + Express + SQLite). Elle doit tourner sur le VPS de l'utilisateur, en HTTPS, pour que **Jade** puisse la tester. Le guide complet est dans `DEPLOIEMENT.md` : suis-le, il est correct. Ce fichier ajoute ce qu'il faut savoir pour ne pas se tromper.

## À demander à l'utilisateur avant de commencer
1. **L'adresse (domaine ou sous-domaine)** qui pointera vers le VPS. Ne rien inventer. Sans HTTPS, ne pas mettre en ligne (mots de passe en clair).
2. **Son adresse e-mail**, à mettre dans `ADMIN_EMAIL` : ce sera le premier compte (Esteban).
3. **L'adresse e-mail de Jade**, pour son compte de test.

## Avant d'installer
- Regarde ce qui tourne déjà sur le VPS (proxy inverse, ports utilisés, autres sites). Le VPS peut héberger d'autres services : **ne remplace pas la config existante**, ajoute seulement le bloc pour NØCTRA. Le port de l'appli est `PORT` (3001 par défaut) ; choisis-en un libre si besoin.
- Node.js 22 LTS est requis.
- Le dossier de données est `DATA_DIR` (base SQLite, fichiers importés, sauvegardes). Il doit être **hors du dossier de l'appli** et sauvegardé.

## Ce qu'il faut faire
1. Copier l'application dans `/opt/noctra`, puis `npm ci` et `npm run build`.
2. Créer `/etc/noctra.env` depuis `.env.example`, avec `ADMIN_EMAIL`, `DATA_DIR` et `HOST=127.0.0.1` (l'appli ne doit être joignable que par le proxy).
3. Service systemd et proxy HTTPS, comme dans `DEPLOIEMENT.md`.
4. Au **premier démarrage**, la base est vide : le premier compte est créé avec `ADMIN_EMAIL` et un **mot de passe provisoire est écrit une seule fois dans le journal** (`journalctl -u noctra`). C'est le seul endroit où il apparaît.
5. Créer le compte de **Jade** : ajouter son e-mail dans `noctra-membres.json` (entrée « Jade »), puis
   `sudo -u noctra env HOME=/opt/noctra DATA_DIR=/var/lib/noctra npm run members -- noctra-membres.json`
   Les autres membres n'ont pas d'e-mail pour l'instant : le script les ignore. Ne pas leur inventer d'adresse.

## Identifiants provisoires
Il n'y a **aucun identifiant fixe** : chaque mot de passe provisoire est généré au moment de la création du compte et affiché une seule fois. Le transmettre à son propriétaire **en message privé**, jamais dans un groupe ni dans un dépôt. À la première connexion, un bandeau invite à choisir son propre mot de passe. Un oubli se règle avec `npm run reset-password -- <email>`.

## Vérifier avant de dire « c'est en ligne »
- La page de connexion s'ouvre en HTTPS, sans avertissement de certificat.
- Connexion avec le compte d'Esteban, changement du mot de passe, déconnexion, reconnexion.
- Connexion avec le compte de Jade.
- Créer un événement, une tâche (depuis un téléphone aussi), importer un fichier.
- `systemctl status noctra` actif et redémarrage automatique (`Restart=on-failure`).
- Une sauvegarde existe dans `DATA_DIR/backups` (`npm run backup`).

## À ne pas faire
- Ne pas ajouter de mode démo, de comptes de test ni de données d'exemple.
- Ne pas mettre de mot de passe, de clé ou de fichier `.env` dans le dépôt.
- Ne pas modifier le design : il suit la charte graphique NØCTRA fournie.
