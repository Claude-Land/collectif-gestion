# Architecture — Collectif, espace de gestion

## 1. Vue d'ensemble

Application web monolithique modulaire, servie par un seul processus Node.js :

- **Interface** : React 19 + TypeScript + Vite, React Router, TanStack Query. Interface responsive en français.
- **API** : Express 4 + TypeScript, validation Zod, authentification par session en cookie `HttpOnly`.
- **Données** : SQLite via `better-sqlite3` (mode WAL, clés étrangères actives, transactions immédiates pour les opérations sensibles).
- **Fichiers** : stockage local dans `data/uploads`, servis uniquement via l'API authentifiée.
- **Tests** : Vitest + Supertest sur une base temporaire réelle.

En production, `npm run build` produit l'interface dans `dist/client` et le serveur dans `dist/server/index.js`. Express sert l'interface et l'API sur le même domaine.

## 2. Entités et relations

| Domaine | Tables | Relations principales |
| --- | --- | --- |
| Identité | `users`, `roles`, `role_permissions`, `user_roles`, `sessions` | Un utilisateur a plusieurs rôles ; un rôle porte des permissions ; les sessions expirent. |
| Événements | `events`, `event_team`, `event_phases` | Un événement a un responsable, une équipe, des phases, des tâches, des documents, des réservations et des écritures financières. |
| Tâches | `tasks`, `task_statuses`, `task_assignees`, `subtasks`, `task_dependencies` | Une tâche appartient à zéro ou un événement et à une phase ; elle a plusieurs assignés, sous-tâches et dépendances. |
| Communication | `comments`, `comment_mentions`, `conversations`, `conversation_members`, `messages`, `message_mentions`, `announcements`, `notifications` | Commentaires polymorphes (événement/tâche), messagerie, annonces et notifications centralisées. |
| Ressources | `resources`, `reservations`, `venues`, `providers`, `contacts`, `library_documents` | Une réservation lie un matériel, un événement et un membre ; les lieux peuvent être rattachés aux événements. |
| Finance | `budget_items`, `finance_entries` | Budget prévisionnel et écritures (dépenses/recettes, factures, paiements) par événement. Les montants sont stockés en centimes. |
| Fichiers | `files`, `attachments` | Un fichier est rattaché à un événement, une tâche ou une écriture financière. |
| Traçabilité | `activity_logs` | Journal des actions importantes, rattaché à l'acteur et au contexte. |

Toutes les dates sont stockées en texte ISO 8601 (UTC). Les montants sont des entiers en centimes.

## 3. Modules et dépendances

1. **Socle** : configuration, base de données, migrations, erreurs, journalisation.
2. **Authentification & permissions** : sessions, rôles personnalisables, catalogue de permissions, contrôle d'accès serveur (permissions + portée par événement/tâche).
3. **Utilisateurs & rôles** : comptes, profils, rôles, réattribution, protection du dernier administrateur.
4. **Événements** : CRUD, archivage, équipe, phases, avancement, calendrier.
5. **Tâches** : statuts personnalisables, assignation multiple, sous-tâches, dépendances (anti-cycle), pièces jointes, commentaires, notifications, Kanban.
6. **Communication** : commentaires avec mentions, messagerie directe et de groupe, annonces, notifications.
7. **Ressources** : inventaire, réservations avec contrôle de disponibilité transactionnel, lieux, prestataires, contacts, documents partagés.
8. **Finance** : budgets, écritures, factures, paiements, comparaison prévu/réel, synthèse consolidée.
9. **Pilotage** : tableau de bord filtré par permissions, journal d'activité, sauvegarde/restauration.
10. **Interface** : pages par module, composants partagés, états de chargement/erreur/vide.

## 4. Ordre de développement

1. Socle + schéma + authentification + permissions ; tests d'accès.
2. Utilisateurs, rôles et profil.
3. Événements, équipe, phases ; tests.
4. Tâches, statuts, dépendances, sous-tâches ; tests.
5. Commentaires, notifications, messagerie, annonces.
6. Ressources, réservations, annuaire, documents.
7. Finance et tableau de bord.
8. Journal d'activité, sauvegarde/restauration.
9. Interface complète puis vérification de bout en bout.

## 5. Sécurité

- Mots de passe hachés avec `scrypt` (sel aléatoire, comparaison en temps constant).
- Jeton de session aléatoire (32 octets) stocké haché (SHA-256) en base ; cookie `HttpOnly`, `SameSite=Lax`, `Secure` derrière HTTPS.
- Toutes les routes `/api` (hors connexion et santé) exigent une session valide.
- Chaque route vérifie une permission et la portée de la ressource côté serveur.
- Les mutations exigent l'en-tête `X-Requested-With: collectif-app` (protection CSRF complémentaire à `SameSite`).
- Téléversements limités en taille et en nombre ; téléchargements contrôlés par les mêmes règles d'accès que leur parent.
- Limitation du débit sur la connexion ; en-têtes de sécurité Helmet.
- Journal d'activité et notifications créés dans les mêmes transactions que les opérations concernées.
- Secrets et configuration par variables d'environnement.

## 6. Performances et intégrité

- Index sur les clés étrangères, les dates, les statuts et les tables de liaison.
- Requêtes agrégées pour l'avancement et les totaux financiers.
- Transactions immédiates pour les réservations (anti-surréservation), les réattributions de rôles et les changements de statut.
- Mode WAL et délai d'attente configuré pour la concurrence de lecture/écriture.
- Interface : mise en cache des requêtes, interrogations périodiques légères pour les notifications et la messagerie, chargement différé des routes.

## 7. Exploitation

- `npm run build && npm start` : démarrage en mode production.
- Base vide au premier démarrage : `ADMIN_EMAIL` (et `ADMIN_PASSWORD`, sinon un mot de passe provisoire est généré) créent le premier compte. Les autres arrivent avec `npm run members`.
- Sauvegarde : archive ZIP (instantané cohérent SQLite + fichiers + manifeste), quotidienne et avec `npm run backup`. Elle n'est pas téléchargeable depuis l'interface.
- Restauration : validation de l'archive et de l'intégrité de la base, sauvegarde de sécurité de la base courante, puis remplacement contrôlé.
