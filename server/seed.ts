import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import { ensureDataDirs, getConfig } from './config';
import { getDb } from './db';
import { DEFAULT_ROLES, DEFAULT_TASK_STATUSES } from '../shared/permissions';

const DAY = 24 * 3600 * 1000;

type SeedResult = { created: boolean; adminEmail?: string; generatedPassword?: string };

function dateOnly(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function seedDefaultRolesAndStatuses(now: string): { roleIds: Record<string, number>; statusIds: Record<string, number> } {
  const db = getDb();
  const roleIds: Record<string, number> = {};
  for (const role of DEFAULT_ROLES) {
    const existing = db.prepare('SELECT id FROM roles WHERE system_key = ?').get(role.key) as { id: number } | undefined;
    let roleId: number;
    if (existing) {
      roleId = existing.id;
    } else {
      const result = db
        .prepare('INSERT INTO roles (name, description, system_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(role.name, role.description, role.key, now, now);
      roleId = Number(result.lastInsertRowid);
      const insertPerm = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
      for (const permission of role.permissions) insertPerm.run(roleId, permission);
    }
    roleIds[role.key] = roleId;
  }
  const statusIds: Record<string, number> = {};
  for (const status of DEFAULT_TASK_STATUSES) {
    const existing = db.prepare('SELECT id FROM task_statuses WHERE name = ? COLLATE NOCASE').get(status.name) as { id: number } | undefined;
    if (existing) {
      statusIds[status.name] = existing.id;
      continue;
    }
    const result = db
      .prepare('INSERT INTO task_statuses (name, color, position, is_done, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(status.name, status.color, status.position, status.isDone ? 1 : 0, status.position === 0 ? 1 : 0, now, now);
    statusIds[status.name] = Number(result.lastInsertRowid);
  }
  return { roleIds, statusIds };
}

export async function ensureSeeded(forceDemo = false): Promise<SeedResult> {
  const db = getDb();
  const config = ensureDataDirs();
  const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (userCount > 0) return { created: false };

  if (config.demoMode || forceDemo) {
    await seedDemoData();
    return { created: true, adminEmail: 'admin@collectif.test' };
  }

  const now = new Date().toISOString();
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@collectif.local').toLowerCase();
  let adminPassword = process.env.ADMIN_PASSWORD || '';
  let generatedPassword: string | undefined;
  if (!adminPassword) {
    generatedPassword = `${crypto.randomBytes(9).toString('base64url')}9A!`;
    adminPassword = generatedPassword;
  }
  const hash = await hashPassword(adminPassword);
  db.transaction(() => {
    const { roleIds } = seedDefaultRolesAndStatuses(now);
    const result = db
      .prepare(
        `INSERT INTO users (email, password_hash, first_name, last_name, status, created_at, updated_at) VALUES (?, ?, 'Administrateur', 'du collectif', 'active', ?, ?)`,
      )
      .run(adminEmail, hash, now, now);
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(Number(result.lastInsertRowid), roleIds.admin);
    db.prepare(
      `INSERT INTO activity_logs (actor_id, action, entity_type, summary, created_at) VALUES (NULL, 'system.initialized', 'system', 'Initialisation de l’espace de gestion du collectif', ?)`,
    ).run(now);
  })();
  console.log(`[collectif] Compte administrateur créé : ${adminEmail}`);
  if (generatedPassword) {
    console.log(`[collectif] Mot de passe initial généré (à conserver puis à changer) : ${generatedPassword}`);
  }
  return { created: true, adminEmail, generatedPassword };
}

export async function seedDemoData(): Promise<void> {
  const db = getDb();
  const config = ensureDataDirs();
  const now = new Date();
  const nowIso = now.toISOString();
  const at = (days: number, hour = 10, minute = 0): string => {
    const d = new Date(now.getTime() + days * DAY);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };
  const minutesAgo = (minutes: number): string => new Date(now.getTime() - minutes * 60000).toISOString();

  const adminHash = await hashPassword('Admin123!');
  const demoHash = await hashPassword('Demo123!');

  db.transaction(() => {
    const { roleIds, statusIds } = seedDefaultRolesAndStatuses(at(-90, 9));

    // ------------------------------ Utilisateurs ------------------------------
    type UserKey = 'camille' | 'sofia' | 'nadia' | 'thomas' | 'lina' | 'marc' | 'ines';
    const users: Record<UserKey, { id: number; name: string }> = {} as any;
    const addUser = (
      key: UserKey,
      firstName: string,
      lastName: string,
      email: string,
      hash: string,
      roleKeys: string[],
      phone: string,
      bio: string,
      lastLogin: string,
    ) => {
      const createdAt = at(-85, 9);
      const result = db
        .prepare(
          `INSERT INTO users (email, password_hash, first_name, last_name, phone, bio, status, created_at, updated_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
        )
        .run(email, hash, firstName, lastName, phone, bio, createdAt, nowIso, lastLogin);
      const id = Number(result.lastInsertRowid);
      const insertRole = db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)');
      for (const rk of roleKeys) insertRole.run(id, roleIds[rk]);
      users[key] = { id, name: `${firstName} ${lastName}` };
    };
    addUser(
      'camille',
      'Camille',
      'Laurent',
      'admin@collectif.test',
      adminHash,
      ['admin'],
      '06 12 45 78 90',
      'Présidente du collectif. Pilote la stratégie, les partenariats et la vie associative.',
      minutesAgo(95),
    );
    addUser(
      'sofia',
      'Sofia',
      'Benali',
      'responsable@collectif.test',
      demoHash,
      ['manager'],
      '06 23 56 78 01',
      'Responsable de production. Coordonne les événements et les équipes.',
      minutesAgo(40),
    );
    addUser(
      'nadia',
      'Nadia',
      'Hamon',
      'nadia@collectif.test',
      demoHash,
      ['manager'],
      '06 34 67 89 12',
      'Responsable partenariats et programmation musicale.',
      at(-1, 18, 20),
    );
    addUser(
      'thomas',
      'Thomas',
      'Moreau',
      'membre@collectif.test',
      demoHash,
      ['member'],
      '06 45 78 90 23',
      'Membre actif : logistique, sécurité et accueil du public.',
      minutesAgo(180),
    );
    addUser(
      'lina',
      'Lina',
      'Dubois',
      'lina@collectif.test',
      demoHash,
      ['member'],
      '06 56 89 01 34',
      'Communication, billetterie et médiation culturelle.',
      at(-1, 14, 5),
    );
    addUser(
      'marc',
      'Marc',
      'Petit',
      'marc@collectif.test',
      demoHash,
      ['member', 'manager'],
      '06 67 90 12 45',
      'Régie technique et son. Référent matériel du collectif.',
      at(-2, 11, 30),
    );
    addUser(
      'ines',
      'Inès',
      'Roux',
      'externe@collectif.test',
      demoHash,
      ['external'],
      '06 78 01 23 56',
      'Collaboratrice externe : accueil, billetterie et animation d’ateliers.',
      at(-1, 10, 45),
    );

    const log = (
      actorKey: UserKey | null,
      action: string,
      summary: string,
      createdAt: string,
      ctx: { entityType?: string; entityId?: number; eventId?: number | null; taskId?: number | null; metadata?: unknown } = {},
    ) => {
      db.prepare(
        `INSERT INTO activity_logs (actor_id, action, entity_type, entity_id, event_id, task_id, summary, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        actorKey ? users[actorKey].id : null,
        action,
        ctx.entityType ?? null,
        ctx.entityId ?? null,
        ctx.eventId ?? null,
        ctx.taskId ?? null,
        summary,
        ctx.metadata === undefined ? null : JSON.stringify(ctx.metadata),
        createdAt,
      );
    };
    const mention = (key: UserKey) => `@[${users[key].name}](user:${users[key].id})`;

    // ------------------------------ Lieux, prestataires, contacts ------------------------------
    const addVenue = (name: string, address: string, capacity: number, contactName: string, email: string, phone: string, notes: string) =>
      Number(
        db
          .prepare(
            `INSERT INTO venues (name, address, capacity, contact_name, email, phone, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(name, address, capacity, contactName, email, phone, notes, at(-80, 10), at(-80, 10)).lastInsertRowid,
      );
    const venueHalle = addVenue(
      'Halle aux Grains',
      '12 quai des Grains, 59000 Lille',
      450,
      'Claire Fontaine',
      'claire.fontaine@halle-grains.fr',
      '03 20 11 22 33',
      'Salle modulable avec régie son et lumière intégrée. Accès livraison par la rue des Meuniers.',
    );
    const venueTheatre = addVenue(
      'Théâtre du Pont',
      '4 place du Pont-Neuf, 59000 Lille',
      180,
      'Bruno Lemaire',
      'regie@theatredulpont.fr',
      '03 20 44 55 66',
      'Petite salle assise, loges à l’étage, piano droit sur scène. Buvette autorisée en accord avec la copropriété.',
    );
    const venueParc = addVenue(
      'Parc des Ateliers',
      'Allée des Ateliers, 59000 Lille',
      800,
      'Mairie de quartier',
      'parc.ateliers@ville-lille.fr',
      '03 20 77 88 99',
      'Espace extérieur avec préau et point d’eau. Autorisation municipale nécessaire pour toute sonorisation.',
    );

    const addProvider = (name: string, service: string, contactName: string, email: string, phone: string, address: string, notes: string) =>
      db
        .prepare(
          `INSERT INTO providers (name, service, contact_name, email, phone, address, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(name, service, contactName, email, phone, address, notes, at(-75, 11), at(-75, 11));
    addProvider('Sonorama', 'Son & lumière', 'David Caron', 'contact@sonorama.fr', '03 20 33 44 55', 'ZI La Pilaterie, Marcq-en-Barœul', 'Prestataire historique du collectif. Devis sous 48 h, remise de 10 %.');
    addProvider('Traiteur Mille Saveurs', 'Restauration & bar', 'Aïcha Mansouri', 'hello@millesaveurs.fr', '06 11 22 33 44', '18 rue des Tanneurs, Lille', 'Options végétariennes et sans gluten. Prévoir commande 10 jours avant.');
    addProvider('Imprimerie Rapide', 'Impression & signalétique', 'Paul Gérard', 'commandes@imprimerierapide.fr', '03 20 55 66 77', '5 boulevard de la Liberté, Lille', 'Affiches A2, flyers et kakémonos. Fichiers PDF CMJN.');
    addProvider('Sécurité Nord', 'Sécurité & secourisme', 'Laurent Bizet', 'devis@securitenord.fr', '03 20 88 99 00', '22 rue Nationale, Lille', 'Agents SSIAP et dispositif de secours. Délai d’embauche : 3 semaines.');

    const addContact = (name: string, organization: string, roleTitle: string, email: string, phone: string, notes: string) =>
      db
        .prepare(
          `INSERT INTO contacts (name, organization, role_title, email, phone, address, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?)`,
        )
        .run(name, organization, roleTitle, email, phone, notes, at(-70, 12), at(-70, 12));
    addContact('Claire Fontaine', 'Halle aux Grains', 'Responsable de salle', 'claire.fontaine@halle-grains.fr', '03 20 11 22 33', 'Référente technique du lieu.');
    addContact('Karim Belkacem', 'Fondation Horizon', 'Chargé de mécénat', 'k.belkacem@fondation-horizon.org', '03 20 90 12 34', 'Suit le dossier de subvention 2026.');
    addContact('Julie Marchand', 'Studio Ju', 'Photographe indépendante', 'julie@studio-ju.fr', '06 22 33 44 55', 'Photographe des deux dernières éditions.');
    addContact('Antoine Lefèvre', 'Auto-entrepreneur', 'Régisseur lumière', 'antoine.lumieres@mail.fr', '06 44 55 66 77', 'Renfort régie pour les gros plateaux.');

    // ------------------------------ Événements & phases ------------------------------
    type PhaseMap = Record<string, number>;
    const addEvent = (input: {
      name: string;
      description: string;
      location: string;
      venueId: number;
      startAt: string;
      endAt: string;
      status: string;
      manager: UserKey;
      createdBy: UserKey;
      archivedAt?: string | null;
      createdAt: string;
      team: { user: UserKey; role: string }[];
      phases: { name: string; description: string; startDate: string | null; endDate: string | null }[];
    }): { id: number; phases: PhaseMap } => {
      const result = db
        .prepare(
          `INSERT INTO events (name, description, location, venue_id, start_at, end_at, status, manager_id, created_by, archived_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.name,
          input.description,
          input.location,
          input.venueId,
          input.startAt,
          input.endAt,
          input.status,
          users[input.manager].id,
          users[input.createdBy].id,
          input.archivedAt ?? null,
          input.createdAt,
          input.createdAt,
        );
      const id = Number(result.lastInsertRowid);
      const insertTeam = db.prepare('INSERT INTO event_team (event_id, user_id, team_role, added_at) VALUES (?, ?, ?, ?)');
      for (const member of input.team) insertTeam.run(id, users[member.user].id, member.role, input.createdAt);
      const insertPhase = db.prepare(
        `INSERT INTO event_phases (event_id, name, description, start_date, end_date, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const phases: PhaseMap = {};
      input.phases.forEach((p, index) => {
        const r = insertPhase.run(id, p.name, p.description, p.startDate, p.endDate, index, input.createdAt, input.createdAt);
        phases[p.name] = Number(r.lastInsertRowid);
      });
      log(input.createdBy, 'event.created', `${users[input.createdBy].name} a créé l’événement « ${input.name} »`, input.createdAt, {
        entityType: 'event',
        entityId: id,
        eventId: id,
      });
      return { id, phases };
    };

    const e1 = addEvent({
      name: 'Festival Les Traversées',
      description:
        'Deux jours de concerts, d’ateliers et de rencontres autour des musiques actuelles. Deux scènes, un village associatif et une programmation familiale l’après-midi.',
      location: '12 quai des Grains, 59000 Lille',
      venueId: venueHalle,
      startAt: at(24, 18),
      endAt: at(25, 23, 30),
      status: 'planned',
      manager: 'sofia',
      createdBy: 'camille',
      createdAt: at(-64, 10),
      team: [
        { user: 'thomas', role: 'Logistique & sécurité' },
        { user: 'lina', role: 'Communication & billetterie' },
        { user: 'marc', role: 'Régie technique' },
        { user: 'ines', role: 'Accueil & billetterie' },
      ],
      phases: [
        { name: 'Conception & programmation', description: 'Choix des artistes, partenaires et grandes orientations.', startDate: dateOnly(at(-64)), endDate: dateOnly(at(-25)) },
        { name: 'Communication & billetterie', description: 'Plan de communication, affiches, billetterie en ligne et presse.', startDate: dateOnly(at(-40)), endDate: dateOnly(at(20)) },
        { name: 'Logistique & technique', description: 'Sécurité, prestataires, bénévoles, matériel et autorisations.', startDate: dateOnly(at(-25)), endDate: dateOnly(at(23)) },
        { name: 'Jour J', description: 'Montage, exploitation et démontage.', startDate: dateOnly(at(24)), endDate: dateOnly(at(25)) },
        { name: 'Bilan', description: 'Bilan financier, retours d’expérience et remerciements.', startDate: dateOnly(at(26)), endDate: dateOnly(at(35)) },
      ],
    });

    const e2 = addEvent({
      name: 'Concert de soutien — Collectif Grand Mix',
      description:
        'Soirée de soutien au Collectif Grand Mix avec trois groupes locaux. Buvette tenue par les bénévoles et exposition photo dans le hall.',
      location: '4 place du Pont-Neuf, 59000 Lille',
      venueId: venueTheatre,
      startAt: at(9, 19, 30),
      endAt: at(9, 23),
      status: 'planned',
      manager: 'nadia',
      createdBy: 'nadia',
      createdAt: at(-29, 11),
      team: [
        { user: 'thomas', role: 'Son' },
        { user: 'ines', role: 'Billetterie & accueil' },
        { user: 'marc', role: 'Logistique' },
        { user: 'lina', role: 'Communication' },
      ],
      phases: [
        { name: 'Préparation', description: 'Communication, billetterie, technique et autorisations.', startDate: dateOnly(at(-29)), endDate: dateOnly(at(8)) },
        { name: 'Jour J', description: 'Montage, balances, concert et démontage.', startDate: dateOnly(at(9)), endDate: dateOnly(at(9)) },
        { name: 'Bilan', description: 'Bilan et remerciements.', startDate: dateOnly(at(10)), endDate: dateOnly(at(15)) },
      ],
    });

    const e3 = addEvent({
      name: 'Atelier fresque collective',
      description: 'Atelier ouvert aux habitants pour créer une fresque participative sur le préau du parc, encadré par deux artistes illustrateurs.',
      location: 'Allée des Ateliers, 59000 Lille',
      venueId: venueParc,
      startAt: at(3, 14),
      endAt: at(3, 18),
      status: 'planned',
      manager: 'lina',
      createdBy: 'lina',
      createdAt: at(-19, 9),
      team: [
        { user: 'ines', role: 'Animation' },
        { user: 'thomas', role: 'Logistique' },
      ],
      phases: [
        { name: 'Préparation', description: 'Matériel, modèles et communication locale.', startDate: dateOnly(at(-19)), endDate: dateOnly(at(2)) },
        { name: 'Atelier', description: 'Accueil, réalisation de la fresque et goûter.', startDate: dateOnly(at(3)), endDate: dateOnly(at(3)) },
        { name: 'Bilan', description: 'Rangement, retour des participants et photos.', startDate: dateOnly(at(4)), endDate: dateOnly(at(8)) },
      ],
    });

    const e4 = addEvent({
      name: 'Soirée de lancement de saison',
      description: 'Présentation de la saison culturelle 2026-2027 et temps convivial avec les adhérents et partenaires.',
      location: '12 quai des Grains, 59000 Lille',
      venueId: venueHalle,
      startAt: at(-18, 19),
      endAt: at(-18, 23, 30),
      status: 'completed',
      manager: 'sofia',
      createdBy: 'camille',
      createdAt: at(-68, 9),
      archivedAt: at(-15, 10),
      team: [
        { user: 'thomas', role: 'Logistique' },
        { user: 'lina', role: 'Communication' },
        { user: 'marc', role: 'Technique' },
      ],
      phases: [
        { name: 'Préparation', description: 'Organisation générale de la soirée.', startDate: dateOnly(at(-68)), endDate: dateOnly(at(-19)) },
        { name: 'Soirée', description: 'Accueil, présentation et temps convivial.', startDate: dateOnly(at(-18)), endDate: dateOnly(at(-18)) },
        { name: 'Bilan', description: 'Rangement et bilan.', startDate: dateOnly(at(-17)), endDate: dateOnly(at(-10)) },
      ],
    });
    db.prepare('UPDATE events SET archived_at = ? WHERE id = ?').run(at(-15, 10), e4.id);
    log('camille', 'event.archived', 'Camille Laurent a archivé l’événement « Soirée de lancement de saison »', at(-15, 10), {
      entityType: 'event',
      entityId: e4.id,
      eventId: e4.id,
    });

    const e5 = addEvent({
      name: 'Marché des créateurs',
      description: 'Marché de créateurs et créatrices locaux (céramique, illustration, textile, sérigraphie) avec ateliers enfants et food-trucks. Projet en cours de cadrage.',
      location: 'Allée des Ateliers, 59000 Lille',
      venueId: venueParc,
      startAt: at(46, 10),
      endAt: at(47, 19),
      status: 'draft',
      manager: 'camille',
      createdBy: 'camille',
      createdAt: at(-5, 15),
      team: [
        { user: 'lina', role: 'Exposants' },
        { user: 'marc', role: 'Logistique' },
        { user: 'ines', role: 'Accueil' },
      ],
      phases: [
        { name: 'Idéation', description: 'Cadrage du projet et budget prévisionnel.', startDate: dateOnly(at(-5)), endDate: dateOnly(at(10)) },
        { name: 'Organisation', description: 'Appel à exposants, logistique et communication.', startDate: dateOnly(at(11)), endDate: dateOnly(at(40)) },
        { name: 'Jour J', description: 'Installation, marché et démontage.', startDate: dateOnly(at(46)), endDate: dateOnly(at(47)) },
      ],
    });

    // ------------------------------ Tâches ------------------------------
    type StatusKey = 'todo' | 'in_progress' | 'review' | 'done';
    const statusIdByKey: Record<StatusKey, number> = {
      todo: statusIds['À faire'],
      in_progress: statusIds['En cours'],
      review: statusIds['En relecture'],
      done: statusIds['Terminé'],
    };
    type TaskRef = { id: number; title: string };
    const addTask = (input: {
      title: string;
      description?: string;
      eventId: number | null;
      phaseId?: number | null;
      status: StatusKey;
      priority: 'low' | 'medium' | 'high' | 'urgent';
      dueDate?: string | null;
      startDate?: string | null;
      assignees: UserKey[];
      createdBy: UserKey;
      createdAt: string;
      completedAt?: string | null;
      subtasks?: { title: string; done: boolean }[];
      logCreate?: boolean;
    }): TaskRef => {
      const statusId = statusIdByKey[input.status];
      const result = db
        .prepare(
          `INSERT INTO tasks (title, description, event_id, phase_id, status_id, priority, due_date, start_date, created_by, created_at, updated_at, completed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title,
          input.description ?? '',
          input.eventId,
          input.phaseId ?? null,
          statusId,
          input.priority,
          input.dueDate ?? null,
          input.startDate ?? null,
          users[input.createdBy].id,
          input.createdAt,
          input.completedAt ?? input.createdAt,
          input.status === 'done' ? (input.completedAt ?? input.createdAt) : null,
        );
      const id = Number(result.lastInsertRowid);
      const insertAssignee = db.prepare('INSERT INTO task_assignees (task_id, user_id, assigned_at) VALUES (?, ?, ?)');
      for (const key of input.assignees) insertAssignee.run(id, users[key].id, input.createdAt);
      if (input.subtasks?.length) {
        const insertSub = db.prepare('INSERT INTO subtasks (task_id, title, is_done, position, created_at) VALUES (?, ?, ?, ?, ?)');
        input.subtasks.forEach((s, index) => insertSub.run(id, s.title, s.done ? 1 : 0, index, input.createdAt));
      }
      if (input.logCreate !== false) {
        log(
          input.createdBy,
          'task.created',
          `${users[input.createdBy].name} a créé la tâche « ${input.title} »${input.assignees.length ? ` et l’a attribuée à ${input.assignees.map((k) => users[k].name).join(', ')}` : ''}`,
          input.createdAt,
          { entityType: 'task', entityId: id, eventId: input.eventId, taskId: id },
        );
      }
      return { id, title: input.title };
    };

    const t1 = addTask({
      title: 'Valider la programmation des deux scènes',
      description: 'Confirmer les 8 artistes, les horaires de passage et les contrats signés.',
      eventId: e1.id,
      phaseId: e1.phases['Conception & programmation'],
      status: 'done',
      priority: 'high',
      dueDate: at(-25, 18),
      assignees: ['sofia', 'lina'],
      createdBy: 'sofia',
      createdAt: at(-55, 10),
      completedAt: at(-26, 16),
      subtasks: [
        { title: 'Recevoir les propositions artistiques', done: true },
        { title: 'Arbitrer la programmation avec le bureau', done: true },
        { title: 'Envoyer les contrats aux artistes', done: true },
      ],
    });
    const t7 = addTask({
      title: 'Rédiger le dossier de presse',
      description: 'Dossier de 8 pages : présentation du festival, programmation, visuels et contacts presse.',
      eventId: e1.id,
      phaseId: e1.phases['Communication & billetterie'],
      status: 'done',
      priority: 'medium',
      dueDate: at(-10, 18),
      assignees: ['lina'],
      createdBy: 'sofia',
      createdAt: at(-32, 11),
      completedAt: at(-11, 15),
      subtasks: [
        { title: 'Rassembler les biographies des artistes', done: true },
        { title: 'Relecture par Sofia', done: true },
      ],
    });
    const t4 = addTask({
      title: 'Confirmer les prestataires techniques (son & lumière)',
      description: 'Valider les devis Sonorama, les besoins en régie et les horaires de montage.',
      eventId: e1.id,
      phaseId: e1.phases['Logistique & technique'],
      status: 'review',
      priority: 'high',
      dueDate: at(1, 12),
      assignees: ['marc'],
      createdBy: 'sofia',
      createdAt: at(-18, 9),
      subtasks: [
        { title: 'Valider la fiche technique', done: true },
        { title: 'Confirmer les horaires de montage', done: false },
      ],
    });
    const t2 = addTask({
      title: 'Finaliser le dossier de sécurité avec la mairie',
      description: 'Dossier détaillé : jauge, dispositif de secours, agents de sécurité, plan d’évacuation et attestations d’assurance.',
      eventId: e1.id,
      phaseId: e1.phases['Logistique & technique'],
      status: 'in_progress',
      priority: 'urgent',
      dueDate: at(-1, 18),
      startDate: at(-12, 9),
      assignees: ['thomas', 'sofia'],
      createdBy: 'sofia',
      createdAt: at(-20, 10),
      subtasks: [
        { title: 'Relire le plan de sécurité', done: true },
        { title: 'Obtenir le visa de la commission', done: false },
        { title: 'Déposer les attestations d’assurance', done: false },
      ],
    });
    const t3 = addTask({
      title: 'Boucler la billetterie en ligne',
      description: 'Finaliser la billetterie HelloAsso, tester le contrôle des billets et préparer la liste des invités.',
      eventId: e1.id,
      phaseId: e1.phases['Communication & billetterie'],
      status: 'in_progress',
      priority: 'high',
      dueDate: at(2, 18),
      startDate: at(-8, 9),
      assignees: ['lina', 'ines'],
      createdBy: 'sofia',
      createdAt: at(-15, 14),
      subtasks: [
        { title: 'Publier la billetterie', done: true },
        { title: 'Configurer le contrôle des billets', done: false },
        { title: 'Relancer les partenaires presse', done: false },
      ],
    });
    const t5 = addTask({
      title: 'Préparer le planning des bénévoles',
      description: 'Constituer les créneaux d’accueil, de bar et de logistique pour les 24 bénévoles.',
      eventId: e1.id,
      phaseId: e1.phases['Logistique & technique'],
      status: 'todo',
      priority: 'medium',
      dueDate: at(5, 18),
      assignees: ['thomas', 'lina'],
      createdBy: 'sofia',
      createdAt: at(-9, 10),
      subtasks: [
        { title: 'Créer le tableau des créneaux', done: false },
        { title: 'Confirmer 20 bénévoles', done: false },
      ],
    });
    const t6 = addTask({
      title: 'Imprimer les supports de communication',
      description: 'Imprimer 300 affiches A2, 2 000 flyers et 4 kakémonos pour le festival.',
      eventId: e1.id,
      phaseId: e1.phases['Communication & billetterie'],
      status: 'todo',
      priority: 'medium',
      dueDate: at(8, 18),
      assignees: ['lina'],
      createdBy: 'sofia',
      createdAt: at(-6, 16),
    });
    const t8 = addTask({
      title: 'Installer la régie son & lumière',
      description: 'Montage des deux scènes, câblage, balances et tests avant l’ouverture des portes.',
      eventId: e1.id,
      phaseId: e1.phases['Jour J'],
      status: 'todo',
      priority: 'urgent',
      dueDate: at(24, 9),
      startDate: at(24, 7),
      assignees: ['marc', 'thomas'],
      createdBy: 'sofia',
      createdAt: at(-4, 11),
      subtasks: [
        { title: 'Prévoir les rallonges et multiprises', done: false },
        { title: 'Tester la console', done: false },
      ],
    });
    const t9 = addTask({
      title: 'Briefing et accueil des bénévoles',
      description: 'Accueil des bénévoles, distribution des badges, rappel des consignes de sécurité et répartition des postes.',
      eventId: e1.id,
      phaseId: e1.phases['Jour J'],
      status: 'todo',
      priority: 'medium',
      dueDate: at(24, 15),
      assignees: ['ines', 'thomas'],
      createdBy: 'sofia',
      createdAt: at(-3, 15),
    });
    const t10 = addTask({
      title: 'Bilan financier et remerciements partenaires',
      description: 'Comparer budget prévu et réalisé, préparer le bilan moral et envoyer les courriers de remerciement.',
      eventId: e1.id,
      phaseId: e1.phases['Bilan'],
      status: 'todo',
      priority: 'low',
      dueDate: at(30, 18),
      assignees: ['sofia'],
      createdBy: 'camille',
      createdAt: at(-2, 9),
    });

    const t11 = addTask({
      title: 'Réserver et tester la sono',
      description: 'Réserver le matériel Sonorama et tester la console avec les groupes.',
      eventId: e2.id,
      phaseId: e2.phases['Préparation'],
      status: 'done',
      priority: 'high',
      dueDate: at(-5, 18),
      assignees: ['marc', 'thomas'],
      createdBy: 'nadia',
      createdAt: at(-24, 10),
      completedAt: at(-6, 15),
      subtasks: [
        { title: 'Réserver 4 micros et 2 DI', done: true },
        { title: 'Tester la table de mixage', done: true },
      ],
    });
    const t12 = addTask({
      title: 'Créer l’affiche et ouvrir la billetterie',
      description: 'Décliner l’affiche du concert, publier sur les réseaux et ouvrir la billetterie en ligne.',
      eventId: e2.id,
      phaseId: e2.phases['Préparation'],
      status: 'in_progress',
      priority: 'high',
      dueDate: at(1, 18),
      startDate: at(-10, 9),
      assignees: ['lina'],
      createdBy: 'nadia',
      createdAt: at(-14, 11),
      subtasks: [
        { title: 'Valider le visuel', done: true },
        { title: 'Publier sur les réseaux', done: false },
        { title: 'Ouvrir la billetterie HelloAsso', done: false },
      ],
    });
    const t13 = addTask({
      title: 'Obtenir l’accord de la copropriété pour la buvette',
      description: 'Envoyer une demande écrite au syndic et obtenir une réponse avant l’impression des affiches.',
      eventId: e2.id,
      phaseId: e2.phases['Préparation'],
      status: 'in_progress',
      priority: 'urgent',
      dueDate: at(-2, 12),
      assignees: ['thomas'],
      createdBy: 'nadia',
      createdAt: at(-12, 9),
    });
    const t14 = addTask({
      title: 'Organiser la logistique du jour J',
      description: 'Transport du matériel, installation de la buvette, signalétique et planning des bénévoles.',
      eventId: e2.id,
      phaseId: e2.phases['Préparation'],
      status: 'todo',
      priority: 'medium',
      dueDate: at(7, 18),
      assignees: ['marc', 'ines'],
      createdBy: 'nadia',
      createdAt: at(-10, 15),
      subtasks: [
        { title: 'Réserver la camionnette', done: true },
        { title: 'Prévoir la monnaie pour la buvette', done: false },
      ],
    });
    const t15 = addTask({
      title: 'Répétition générale',
      description: 'Balances et filage complet avec les trois groupes la veille du concert.',
      eventId: e2.id,
      phaseId: e2.phases['Préparation'],
      status: 'todo',
      priority: 'high',
      dueDate: at(8, 15),
      assignees: ['thomas'],
      createdBy: 'nadia',
      createdAt: at(-7, 10),
    });

    const t16 = addTask({
      title: 'Acheter le matériel de peinture et les supports',
      description: 'Peintures acryliques, pinceaux, rouleaux, adhésif de masquage et deux panneaux de bois.',
      eventId: e3.id,
      phaseId: e3.phases['Préparation'],
      status: 'in_progress',
      priority: 'medium',
      dueDate: at(1, 18),
      assignees: ['ines'],
      createdBy: 'lina',
      createdAt: at(-12, 10),
      subtasks: [
        { title: 'Comparer deux fournisseurs', done: true },
        { title: 'Passer commande', done: false },
      ],
    });
    const t17 = addTask({
      title: 'Préparer les modèles et le déroulé de l’atelier',
      description: 'Préparer trois modèles de fresque, le déroulé en quatre étapes et les consignes pour les enfants.',
      eventId: e3.id,
      phaseId: e3.phases['Préparation'],
      status: 'todo',
      priority: 'high',
      dueDate: at(0, 18),
      assignees: ['lina'],
      createdBy: 'lina',
      createdAt: at(-8, 14),
    });
    const t18 = addTask({
      title: 'Informer les habitants du quartier',
      description: 'Affiches chez les commerçants, publication sur le groupe de quartier et relais par la mairie.',
      eventId: e3.id,
      phaseId: e3.phases['Préparation'],
      status: 'done',
      priority: 'low',
      dueDate: at(-4, 12),
      assignees: ['lina'],
      createdBy: 'lina',
      createdAt: at(-15, 9),
      completedAt: at(-4, 17),
    });

    addTask({
      title: 'Préparer la soirée de lancement',
      description: 'Préparer le conducteur de la soirée, la technique et l’accueil des partenaires.',
      eventId: e4.id,
      phaseId: e4.phases['Préparation'],
      status: 'done',
      priority: 'high',
      dueDate: at(-19, 18),
      assignees: ['thomas', 'lina'],
      createdBy: 'sofia',
      createdAt: at(-50, 10),
      completedAt: at(-19, 16),
    });
    addTask({
      title: 'Bilan de la soirée et rangement',
      description: 'Ranger le matériel, récupérer les clés et rédiger le bilan.',
      eventId: e4.id,
      phaseId: e4.phases['Bilan'],
      status: 'done',
      priority: 'medium',
      dueDate: at(-14, 12),
      assignees: ['marc'],
      createdBy: 'sofia',
      createdAt: at(-40, 10),
      completedAt: at(-14, 16),
    });

    const t22 = addTask({
      title: 'Définir le budget prévisionnel du marché',
      description: 'Chiffrer le lieu, la communication, les assurances et les ateliers. Valider avec le bureau.',
      eventId: e5.id,
      phaseId: e5.phases['Idéation'],
      status: 'in_progress',
      priority: 'high',
      dueDate: at(4, 18),
      startDate: at(-4, 9),
      assignees: ['camille'],
      createdBy: 'sofia',
      createdAt: at(-4, 10),
    });
    const t23 = addTask({
      title: 'Repérer les artisans exposants',
      description: 'Constituer une première liste de 25 créateurs locaux et vérifier leur disponibilité.',
      eventId: e5.id,
      phaseId: e5.phases['Organisation'],
      status: 'todo',
      priority: 'medium',
      dueDate: at(12, 18),
      assignees: ['camille', 'lina'],
      createdBy: 'sofia',
      createdAt: at(-3, 11),
    });
    addTask({
      title: 'Préparer l’appel à exposants',
      description: 'Rédiger le règlement, le formulaire d’inscription et la grille tarifaire des stands.',
      eventId: e5.id,
      phaseId: e5.phases['Organisation'],
      status: 'todo',
      priority: 'low',
      dueDate: at(20, 18),
      assignees: ['lina'],
      createdBy: 'camille',
      createdAt: at(-2, 14),
    });

    // Dépendances
    const addDependency = (task: TaskRef, dependsOn: TaskRef) => {
      db.prepare('INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES (?, ?, ?)').run(
        task.id,
        dependsOn.id,
        at(-2, 12),
      );
    };
    addDependency(t6, t3);
    addDependency(t8, t4);
    addDependency(t15, t14);
    addDependency(t9, t5);
    log('sofia', 'task.dependency_added', `Sofia Benali a ajouté la dépendance « ${t3.title} » à « ${t6.title} »`, at(-2, 12), {
      entityType: 'task',
      entityId: t6.id,
      eventId: e1.id,
      taskId: t6.id,
    });

    // ------------------------------ Commentaires ------------------------------
    const addComment = (
      entityType: 'event' | 'task',
      entityId: number,
      author: UserKey,
      body: string,
      createdAt: string,
      mentioned: UserKey[],
      eventId: number,
      taskId: number | null,
    ) => {
      const result = db
        .prepare('INSERT INTO comments (entity_type, entity_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(entityType, entityId, users[author].id, body, createdAt, createdAt);
      const commentId = Number(result.lastInsertRowid);
      for (const key of mentioned) {
        db.prepare('INSERT OR IGNORE INTO comment_mentions (comment_id, user_id) VALUES (?, ?)').run(commentId, users[key].id);
      }
      log(author, 'comment.created', `${users[author].name} a commenté ${entityType === 'event' ? 'un événement' : 'une tâche'}`, createdAt, {
        entityType,
        entityId,
        eventId,
        taskId,
      });
      return commentId;
    };
    addComment(
      'event',
      e1.id,
      'camille',
      'Très belle programmation ! Pensez à m’envoyer le plan de communication final pour les partenaires.',
      at(-12, 11),
      [],
      e1.id,
      null,
    );
    addComment(
      'event',
      e1.id,
      'sofia',
      `Point logistique jeudi à 18 h. ${mention('thomas')} peux-tu apporter le plan de sécurité mis à jour ? ${mention('camille')} peux-tu valider l’enveloppe technique lors du point budgétaire ?`,
      at(-1, 14),
      ['thomas', 'camille'],
      e1.id,
      null,
    );
    addComment('event', e1.id, 'thomas', 'Oui, je l’ai relu ce matin. Il me manque encore l’attestation d’assurance.', at(-1, 16), [], e1.id, null);
    addComment(
      'event',
      e1.id,
      'ines',
      'Je m’occupe des badges d’accès et du point billetterie avec Lina. Tout sera prêt lundi.',
      minutesAgo(35),
      [],
      e1.id,
      null,
    );
    addComment(
      'task',
      t2.id,
      'sofia',
      `${mention('thomas')} c’est le point bloquant pour le dossier de sécurité, tiens-moi au courant aujourd’hui.`,
      at(-1, 11),
      ['thomas'],
      e1.id,
      t2.id,
    );
    addComment('task', t2.id, 'thomas', 'La commission se réunit vendredi. Je dépose l’attestation d’assurance demain matin.', at(-1, 12, 15), [], e1.id, t2.id);
    addComment(
      'task',
      t3.id,
      'lina',
      'Billetterie en ligne : 312 billets vendus. Il reste à configurer le contrôle des billets pour l’équipe d’accueil.',
      at(-1, 17),
      [],
      e1.id,
      t3.id,
    );
    addComment('task', t12.id, 'lina', 'Le visuel est validé, je publie l’affiche demain matin.', minutesAgo(50), [], e2.id, t12.id);
    addComment('event', e2.id, 'nadia', 'Merci à tous ! La buvette est confirmée, il reste l’accord écrit de la copropriété.', at(-1, 9, 30), [], e2.id, null);

    // ------------------------------ Budgets et financements ------------------------------
    const addBudget = (eventId: number, category: string, label: string, plannedCents: number, notes = '') => {
      db.prepare('INSERT INTO budget_items (event_id, category, label, planned_cents, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        eventId,
        category,
        label,
        plannedCents,
        notes,
        at(-35, 10),
        at(-35, 10),
      );
    };
    addBudget(e1.id, 'Lieu', 'Location des espaces et ménage', 250000, 'Deux jours + montage la veille.');
    addBudget(e1.id, 'Technique', 'Son, lumière et régie', 680000);
    addBudget(e1.id, 'Programmation', 'Cachets artistes et droits', 900000);
    addBudget(e1.id, 'Communication', 'Affiches, presse et réseaux sociaux', 220000);
    addBudget(e1.id, 'Restauration', 'Bar, catering artistes et bénévoles', 180000);
    addBudget(e1.id, 'Sécurité', 'Agents de sécurité et secourisme', 150000);
    addBudget(e1.id, 'Assurance', 'Assurance événementielle', 80000);
    addBudget(e1.id, 'Administratif', 'SACEM, frais bancaires et divers', 60000);
    log('sofia', 'budget.item_added', 'Sofia Benali a établi le budget prévisionnel de « Festival Les Traversées »', at(-35, 10), {
      entityType: 'event',
      entityId: e1.id,
      eventId: e1.id,
    });

    addBudget(e2.id, 'Lieu', 'Location du Théâtre du Pont', 80000);
    addBudget(e2.id, 'Technique', 'Sonorisation et éclairage', 120000);
    addBudget(e2.id, 'Communication', 'Affiches et billetterie', 60000);
    addBudget(e2.id, 'Restauration', 'Buvette et collation artistes', 40000);

    addBudget(e3.id, 'Matériel', 'Peinture, supports et pinceaux', 45000);
    addBudget(e3.id, 'Restauration', 'Goûter participatif', 30000);

    addBudget(e4.id, 'Lieu', 'Location de la Halle aux Grains', 150000);
    addBudget(e4.id, 'Technique', 'Son et lumière', 180000);
    addBudget(e4.id, 'Restauration', 'Cocktail et boissons', 140000);
    addBudget(e4.id, 'Communication', 'Invitations et captation', 90000);

    addBudget(e5.id, 'Lieu', 'Aménagement du parc et barnums', 200000);
    addBudget(e5.id, 'Communication', 'Affiches, réseaux sociaux et signalétique', 80000);
    addBudget(e5.id, 'Animation', 'Ateliers enfants et musiciens', 120000);

    const seededFiles: string[] = [];
    const addSeededFile = (originalName: string, content: string, mimeType: string, uploader: UserKey, createdAt: string): number => {
      const ext = path.extname(originalName).toLowerCase() || '.txt';
      const storedName = `${crypto.randomUUID()}${ext}`;
      fs.writeFileSync(path.join(config.uploadsDir, storedName), content, 'utf8');
      seededFiles.push(storedName);
      return Number(
        db
          .prepare('INSERT INTO files (original_name, stored_name, mime_type, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(originalName, storedName, mimeType, Buffer.byteLength(content, 'utf8'), users[uploader].id, createdAt).lastInsertRowid,
      );
    };

    type EntryInput = {
      kind: 'expense' | 'income';
      category: string;
      label: string;
      amountCents: number;
      entryDate: string;
      dueDate?: string | null;
      paid: boolean;
      method?: string | null;
      invoiceNumber?: string | null;
      invoiceDate?: string | null;
      counterparty?: string | null;
      notes?: string;
      createdBy: UserKey;
      createdAt: string;
      log?: boolean;
      file?: { name: string; content: string };
    };
    const addEntry = (eventId: number, data: EntryInput): number => {
      const result = db
        .prepare(
          `INSERT INTO finance_entries (event_id, kind, category, label, amount_cents, entry_date, due_date, payment_status, paid_at, payment_method,
             invoice_number, invoice_date, counterparty, notes, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          eventId,
          data.kind,
          data.category,
          data.label,
          data.amountCents,
          data.entryDate,
          data.dueDate ?? null,
          data.paid ? 'paid' : 'pending',
          data.paid ? data.entryDate + 'T10:00:00.000Z' : null,
          data.method ?? (data.paid ? 'transfer' : null),
          data.invoiceNumber ?? null,
          data.invoiceDate ?? null,
          data.counterparty ?? null,
          data.notes ?? '',
          users[data.createdBy].id,
          data.createdAt,
          data.createdAt,
        );
      const id = Number(result.lastInsertRowid);
      if (data.file) {
        const fileId = addSeededFile(data.file.name, data.file.content, 'text/plain; charset=utf-8', data.createdBy, data.createdAt);
        db.prepare('INSERT INTO attachments (entity_type, entity_id, file_id, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
          'finance_entry',
          id,
          fileId,
          users[data.createdBy].id,
          data.createdAt,
        );
      }
      if (data.log !== false) {
        const amount = (data.amountCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 }) + ' €';
        const kindLabel = data.kind === 'expense' ? (data.invoiceNumber ? 'la facture' : 'la dépense') : data.invoiceNumber ? 'la facture client' : 'la recette';
        log(data.createdBy, data.kind === 'expense' ? 'finance.expense_added' : 'finance.income_added', `${users[data.createdBy].name} a enregistré ${kindLabel} « ${data.label} » de ${amount}`, data.createdAt, {
          entityType: 'event',
          entityId: eventId,
          eventId,
        });
      }
      return id;
    };

    // Festival Les Traversées
    const invoiceText = `FACTURE N° FAC-HAG-2026-104\n\nHalle aux Grains\n12 quai des Grains, 59000 Lille\n\nClient : Collectif Trajectoire\nObjet : Acompte location de salle — Festival Les Traversées\nDates : ${dateOnly(at(24))} au ${dateOnly(at(25))}\n\nMontant HT : 750,00 €\nTVA 20 % : 150,00 €\nTotal TTC : 900,00 €\n\nPaiement reçu par virement le ${dateOnly(at(-38))}.\n`;
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Lieu',
      label: 'Acompte Halle aux Grains',
      amountCents: 90000,
      entryDate: dateOnly(at(-40)),
      dueDate: dateOnly(at(-35)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'FAC-HAG-2026-104',
      invoiceDate: dateOnly(at(-40)),
      counterparty: 'Halle aux Grains',
      notes: 'Acompte de 30 % pour la location des deux journées.',
      createdBy: 'sofia',
      createdAt: at(-40, 11),
      file: { name: 'facture-acompte-halle.txt', content: invoiceText },
    });
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Lieu',
      label: 'Solde Halle aux Grains',
      amountCents: 160000,
      entryDate: dateOnly(at(-5)),
      dueDate: dateOnly(at(15)),
      paid: false,
      invoiceNumber: 'FAC-HAG-2026-121',
      invoiceDate: dateOnly(at(-5)),
      counterparty: 'Halle aux Grains',
      notes: 'Solde à régler après l’événement.',
      createdBy: 'sofia',
      createdAt: at(-5, 14),
    });
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Technique',
      label: 'Location console son + micros',
      amountCents: 145000,
      entryDate: dateOnly(at(-12)),
      dueDate: dateOnly(at(10)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'SON-2026-88',
      invoiceDate: dateOnly(at(-12)),
      counterparty: 'Sonorama',
      createdBy: 'sofia',
      createdAt: at(-12, 10),
    });
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Technique',
      label: 'Prestation lumière scène principale',
      amountCents: 120000,
      entryDate: dateOnly(at(-2)),
      dueDate: dateOnly(at(3)),
      paid: false,
      invoiceNumber: 'LUM-458',
      invoiceDate: dateOnly(at(-2)),
      counterparty: 'Sonorama',
      createdBy: 'sofia',
      createdAt: at(-2, 16),
    });
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Communication',
      label: 'Campagne d’affichage et flyers',
      amountCents: 85000,
      entryDate: dateOnly(at(-1)),
      dueDate: dateOnly(at(5)),
      paid: false,
      invoiceNumber: 'AFF-771',
      invoiceDate: dateOnly(at(-1)),
      counterparty: 'Imprimerie Rapide',
      notes: '300 affiches A2, 2 000 flyers, 4 kakémonos.',
      createdBy: 'sofia',
      createdAt: at(-1, 15),
    });
    addEntry(e1.id, {
      kind: 'expense',
      category: 'Assurance',
      label: 'Assurance événementielle',
      amountCents: 80000,
      entryDate: dateOnly(at(-15)),
      paid: true,
      method: 'card',
      invoiceNumber: 'ASS-2026-300',
      invoiceDate: dateOnly(at(-15)),
      counterparty: 'Assur’Collectif',
      createdBy: 'sofia',
      createdAt: at(-15, 9),
    });
    addEntry(e1.id, {
      kind: 'income',
      category: 'Subvention',
      label: 'Subvention municipale 2026',
      amountCents: 800000,
      entryDate: dateOnly(at(-30)),
      paid: true,
      method: 'transfer',
      counterparty: 'Ville de Lille',
      notes: 'Aide à la création événementielle.',
      createdBy: 'camille',
      createdAt: at(-30, 11),
    });
    addEntry(e1.id, {
      kind: 'income',
      category: 'Billetterie',
      label: 'Prévente billetterie (1er palier)',
      amountCents: 420000,
      entryDate: dateOnly(at(-7)),
      paid: true,
      method: 'transfer',
      counterparty: 'HelloAsso',
      createdBy: 'sofia',
      createdAt: at(-7, 10),
    });
    addEntry(e1.id, {
      kind: 'income',
      category: 'Partenariat',
      label: 'Partenariat média — Radio Horizon',
      amountCents: 150000,
      entryDate: dateOnly(at(-3)),
      dueDate: dateOnly(at(10)),
      paid: false,
      invoiceNumber: 'PART-2026-03',
      invoiceDate: dateOnly(at(-3)),
      counterparty: 'Radio Horizon',
      notes: 'Contrepartie : présence du logo sur les supports et 2 interviews.',
      createdBy: 'camille',
      createdAt: at(-3, 14),
    });

    // Concert de soutien
    addEntry(e2.id, {
      kind: 'expense',
      category: 'Lieu',
      label: 'Acompte Théâtre du Pont',
      amountCents: 30000,
      entryDate: dateOnly(at(-20)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'TDP-2026-014',
      invoiceDate: dateOnly(at(-20)),
      counterparty: 'Théâtre du Pont',
      createdBy: 'nadia',
      createdAt: at(-20, 11),
    });
    addEntry(e2.id, {
      kind: 'expense',
      category: 'Technique',
      label: 'Location sono complète',
      amountCents: 78000,
      entryDate: dateOnly(at(-5)),
      dueDate: dateOnly(at(7)),
      paid: false,
      invoiceNumber: 'SON-2026-92',
      invoiceDate: dateOnly(at(-5)),
      counterparty: 'Sonorama',
      createdBy: 'nadia',
      createdAt: at(-5, 15),
    });
    addEntry(e2.id, {
      kind: 'expense',
      category: 'Communication',
      label: 'Impression affiches concert',
      amountCents: 24000,
      entryDate: dateOnly(at(-3)),
      paid: true,
      method: 'card',
      invoiceNumber: 'AFF-782',
      invoiceDate: dateOnly(at(-3)),
      counterparty: 'Imprimerie Rapide',
      createdBy: 'nadia',
      createdAt: at(-3, 10),
    });
    addEntry(e2.id, {
      kind: 'income',
      category: 'Billetterie',
      label: 'Préventes billetterie concert',
      amountCents: 84000,
      entryDate: dateOnly(at(-1)),
      paid: true,
      method: 'transfer',
      counterparty: 'HelloAsso',
      createdBy: 'nadia',
      createdAt: at(-1, 17),
    });

    // Atelier fresque
    addEntry(e3.id, {
      kind: 'expense',
      category: 'Matériel',
      label: 'Matériel Beaux-Arts',
      amountCents: 28500,
      entryDate: dateOnly(at(-1)),
      dueDate: dateOnly(at(2)),
      paid: false,
      invoiceNumber: 'BA-2026-551',
      invoiceDate: dateOnly(at(-1)),
      counterparty: 'Cultura Lille',
      createdBy: 'lina',
      createdAt: at(-1, 12),
    });
    addEntry(e3.id, {
      kind: 'income',
      category: 'Subvention',
      label: 'Aide du conseil de quartier',
      amountCents: 40000,
      entryDate: dateOnly(at(-10)),
      paid: true,
      method: 'transfer',
      counterparty: 'Conseil de quartier',
      createdBy: 'lina',
      createdAt: at(-10, 9),
    });

    // Soirée archivée
    addEntry(e4.id, {
      kind: 'expense',
      category: 'Lieu',
      label: 'Location Halle aux Grains',
      amountCents: 150000,
      entryDate: dateOnly(at(-40)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'HAG-2026-077',
      invoiceDate: dateOnly(at(-40)),
      counterparty: 'Halle aux Grains',
      createdBy: 'sofia',
      createdAt: at(-40, 10),
    });
    addEntry(e4.id, {
      kind: 'expense',
      category: 'Technique',
      label: 'Son et lumière de la soirée',
      amountCents: 180000,
      entryDate: dateOnly(at(-18)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'SON-2026-71',
      invoiceDate: dateOnly(at(-18)),
      counterparty: 'Sonorama',
      createdBy: 'sofia',
      createdAt: at(-17, 10),
    });
    addEntry(e4.id, {
      kind: 'expense',
      category: 'Restauration',
      label: 'Cocktail de lancement',
      amountCents: 140000,
      entryDate: dateOnly(at(-18)),
      paid: true,
      method: 'transfer',
      invoiceNumber: 'TMS-2026-190',
      invoiceDate: dateOnly(at(-18)),
      counterparty: 'Traiteur Mille Saveurs',
      createdBy: 'sofia',
      createdAt: at(-17, 11),
    });
    addEntry(e4.id, {
      kind: 'expense',
      category: 'Communication',
      label: 'Invitations et captation vidéo',
      amountCents: 90000,
      entryDate: dateOnly(at(-22)),
      paid: true,
      method: 'card',
      invoiceNumber: 'COM-2026-012',
      invoiceDate: dateOnly(at(-22)),
      counterparty: 'Studio Ju',
      createdBy: 'sofia',
      createdAt: at(-22, 14),
    });
    addEntry(e4.id, {
      kind: 'income',
      category: 'Billetterie',
      label: 'Entrées et adhésions',
      amountCents: 520000,
      entryDate: dateOnly(at(-18)),
      paid: true,
      method: 'card',
      counterparty: 'Public',
      createdBy: 'sofia',
      createdAt: at(-18, 23),
    });
    addEntry(e4.id, {
      kind: 'income',
      category: 'Sponsoring',
      label: 'Mécénat Fondation Horizon',
      amountCents: 450000,
      entryDate: dateOnly(at(-25)),
      paid: true,
      method: 'transfer',
      counterparty: 'Fondation Horizon',
      createdBy: 'camille',
      createdAt: at(-25, 10),
    });
    addEntry(e4.id, {
      kind: 'income',
      category: 'Subvention',
      label: 'Subvention de fonctionnement',
      amountCents: 280000,
      entryDate: dateOnly(at(-35)),
      paid: true,
      method: 'transfer',
      counterparty: 'Ville de Lille',
      createdBy: 'camille',
      createdAt: at(-35, 10),
    });

    // ------------------------------ Documents ------------------------------
    const planningFileId = addSeededFile(
      'planning-technique-previsionnel.txt',
      `FESTIVAL LES TRAVERSÉES — PLANNING TECHNIQUE PRÉVISIONNEL\n\nJ-1 (${dateOnly(at(23))})\n07h30 : accès livraison, déchargement camion\n09h00 : montage scène A (Sonorama)\n14h00 : montage scène B et village associatif\n18h00 : tests son et lumière\n\nJOUR 1 (${dateOnly(at(24))})\n08h00 : arrivée des artistes, balances\n12h00 : installation buvette et accueil\n17h30 : briefing bénévoles\n18h30 : ouverture au public\n\nJOUR 2 (${dateOnly(at(25))})\n11h00 : ateliers famille\n18h30 : ouverture des portes\n00h30 : fin du festival, début du démontage\n`,
      'text/plain; charset=utf-8',
      'marc',
      at(-3, 10),
    );
    db.prepare('INSERT INTO attachments (entity_type, entity_id, file_id, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      'event',
      e1.id,
      planningFileId,
      users.marc.id,
      at(-3, 10),
    );
    log('marc', 'attachment.added', 'Marc Petit a ajouté le fichier « planning-technique-previsionnel.txt » à l’événement « Festival Les Traversées »', at(-3, 10), {
      entityType: 'event',
      entityId: e1.id,
      eventId: e1.id,
    });

    const addLibraryDoc = (title: string, description: string, category: string, fileName: string, content: string, uploader: UserKey, createdAt: string) => {
      const fileId = addSeededFile(fileName, content, 'text/plain; charset=utf-8', uploader, createdAt);
      db.prepare(
        'INSERT INTO library_documents (title, description, category, file_id, uploaded_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(title, description, category, fileId, users[uploader].id, createdAt, createdAt);
      log(uploader, 'library.added', `${users[uploader].name} a ajouté « ${title} » aux documents partagés`, createdAt, {
        entityType: 'library_document',
      });
    };
    addLibraryDoc(
      'Charte de partenariat 2026',
      'Principes de collaboration avec les partenaires publics et privés du collectif.',
      'charter',
      'charte-partenariat-2026.txt',
      `CHARTE DE PARTENARIAT — COLLECTIF TRAJECTOIRE — 2026\n\n1. Valeurs partagées : accessibilité, diversité, respect et sobriété.\n2. Contreparties : visibilité sur les supports et retours chiffrés sous 30 jours.\n3. Paiement : facture émise après validation du bilan.\n4. Données personnelles : aucune transmission de fichiers d’adhérents.\n`,
      'camille',
      at(-28, 11),
    );
    addLibraryDoc(
      'Modèle de convention de prestation',
      'Trame à adapter pour les prestataires techniques et artistiques.',
      'contract',
      'modele-convention-prestation.txt',
      `CONVENTION DE PRESTATION — MODÈLE\n\nEntre : Collectif Trajectoire, association loi 1901\nEt : [Prestataire]\n\nArticle 1 — Objet de la prestation\nArticle 2 — Dates et lieu d’exécution\nArticle 3 — Montant et modalités de paiement (30 % à la commande, solde à 30 jours)\nArticle 4 — Assurance et obligations\nArticle 5 — Annulation et force majeure\n`,
      'sofia',
      at(-22, 15),
    );
    addLibraryDoc(
      'Plan d’évacuation — Halle aux Grains',
      'Plan général et consignes de sécurité transmis par la salle.',
      'plan',
      'plan-evacuation-halle.txt',
      `PLAN D’ÉVACUATION — HALLE AUX GRAINS\n\nIssue A : quai des Grains (accès PMR)\nIssue B : rue des Meuniers\nIssue C : cour intérieure\nPoint de rassemblement : place des Grains\nConsigne : ne jamais obstruer les issues A et B.\n`,
      'thomas',
      at(-14, 9),
    );

    // ------------------------------ Ressources & réservations ------------------------------
    const addResource = (
      name: string,
      category: string,
      quantityTotal: number,
      condition: string,
      status: string,
      description: string,
      storageLocation: string,
      serialNumber: string | null,
      purchaseValueCents: number | null,
    ) =>
      Number(
        db
          .prepare(
            `INSERT INTO resources (name, category, description, quantity_total, condition, status, serial_number, purchase_date, purchase_value_cents, storage_location, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(name, category, description, quantityTotal, condition, status, serialNumber, serialNumber ? dateOnly(at(-400)) : null, purchaseValueCents, storageLocation, at(-70, 10), at(-70, 10))
          .lastInsertRowid,
      );
    log('marc', 'resource.created', 'Marc Petit a initialisé l’inventaire du matériel du collectif', at(-70, 10), { entityType: 'resource' });
    const rEnceintes = addResource('Enceintes actives QSC K12', 'sound', 8, 'good', 'active', 'Enceintes amplifiées 12 pouces, pieds et housses inclus.', 'Local A — étagère 2', 'QSC-K12-2024', 720000);
    const rConsole = addResource('Table de mixage numérique', 'sound', 2, 'good', 'active', 'Console 16 pistes avec flight case.', 'Local A — armoire', 'MIX-16-02', 180000);
    const rProjecteurs = addResource('Projecteurs LED PAR', 'lighting', 16, 'good', 'active', 'Projecteurs LED RGBW avec équerres.', 'Local B — palette 1', null, 112000);
    const rLyres = addResource('Jeux de lumière robotisés', 'lighting', 4, 'worn', 'active', 'Lycres mobiles 150 W, révision à prévoir fin de saison.', 'Local B — volant', 'LYRE-04', 240000);
    const rTables = addResource('Tables pliantes 180 cm', 'furniture', 30, 'good', 'active', 'Tables en mélaminé gris, pliables.', 'Local C — rangement haut', null, 180000);
    const rChaises = addResource('Chaises pliantes', 'furniture', 80, 'good', 'active', 'Chaises noires, stockées par 10.', 'Local C — rangement bas', null, 160000);
    const rVideo = addResource('Vidéoprojecteur Full HD', 'computer', 3, 'good', 'active', 'Vidéoprojecteurs 4500 lumens avec câbles HDMI.', 'Bureau — placard', 'VP-4500-A/B/C', 135000);
    const rCamion = addResource('Camionnette utilitaire', 'vehicle', 1, 'good', 'active', 'Renault Trafic, 9 m³, attelage.', 'Parking rue des Meuniers', 'FT-482-QR', 1650000);
    const rBarrieres = addResource('Barrières Vauban', 'staging', 20, 'good', 'active', 'Barrières mobiles 2 mètres.', 'Local C — extérieur', null, 140000);
    addResource('Groupe électrogène 6 kVA', 'other', 2, 'worn', 'maintenance', 'En révision chez le réparateur (roulement à changer).', 'Atelier partenaire', 'GE-6KVA-01', 95000);
    addResource('Ancien vidéoprojecteur', 'computer', 1, 'worn', 'retired', 'Retiré de l’inventaire actif, à donner.', 'Bureau', null, 0);

    const addReservation = (input: {
      resourceId: number;
      quantity: number;
      eventId: number | null;
      by: UserKey;
      startAt: string;
      endAt: string;
      status: 'reserved' | 'checked_out';
      notes: string;
      createdAt: string;
      resourceName: string;
      eventName?: string;
    }) => {
      const result = db
        .prepare(
          `INSERT INTO reservations (resource_id, event_id, reserved_by, quantity, start_at, end_at, status, notes, created_at, updated_at, checked_out_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.resourceId,
          input.eventId,
          users[input.by].id,
          input.quantity,
          input.startAt,
          input.endAt,
          input.status,
          input.notes,
          input.createdAt,
          input.createdAt,
          input.status === 'checked_out' ? input.startAt : null,
        );
      const id = Number(result.lastInsertRowid);
      log(
        input.by,
        input.status === 'checked_out' ? 'reservation.checked_out' : 'reservation.created',
        `${users[input.by].name} a ${input.status === 'checked_out' ? 'sorti' : 'réservé'} ${input.quantity} × « ${input.resourceName} »${input.eventName ? ` pour « ${input.eventName} »` : ''}`,
        input.createdAt,
        { entityType: 'reservation', entityId: id, eventId: input.eventId },
      );
    };
    addReservation({
      resourceId: rEnceintes,
      quantity: 6,
      eventId: e1.id,
      by: 'marc',
      startAt: at(23, 9),
      endAt: at(26, 12),
      status: 'reserved',
      notes: 'Scène A (4) + retours scène B (2).',
      createdAt: at(-6, 11),
      resourceName: 'Enceintes actives QSC K12',
      eventName: 'Festival Les Traversées',
    });
    addReservation({
      resourceId: rEnceintes,
      quantity: 2,
      eventId: e2.id,
      by: 'thomas',
      startAt: at(8, 14),
      endAt: at(10, 10),
      status: 'reserved',
      notes: 'Son façade salle.',
      createdAt: at(-4, 15),
      resourceName: 'Enceintes actives QSC K12',
      eventName: 'Concert de soutien — Collectif Grand Mix',
    });
    addReservation({
      resourceId: rConsole,
      quantity: 1,
      eventId: e2.id,
      by: 'thomas',
      startAt: at(8, 14),
      endAt: at(10, 10),
      status: 'reserved',
      notes: 'Console principale.',
      createdAt: at(-4, 15),
      resourceName: 'Table de mixage numérique',
      eventName: 'Concert de soutien — Collectif Grand Mix',
    });
    addReservation({
      resourceId: rProjecteurs,
      quantity: 12,
      eventId: e1.id,
      by: 'marc',
      startAt: at(23, 9),
      endAt: at(26, 12),
      status: 'reserved',
      notes: '8 scène A, 4 éclairage salle.',
      createdAt: at(-6, 11),
      resourceName: 'Projecteurs LED PAR',
      eventName: 'Festival Les Traversées',
    });
    addReservation({
      resourceId: rTables,
      quantity: 15,
      eventId: e1.id,
      by: 'thomas',
      startAt: at(24, 8),
      endAt: at(25, 23, 59),
      status: 'reserved',
      notes: 'Buvette, village associatif et catering.',
      createdAt: at(-5, 9),
      resourceName: 'Tables pliantes 180 cm',
      eventName: 'Festival Les Traversées',
    });
    addReservation({
      resourceId: rChaises,
      quantity: 40,
      eventId: e2.id,
      by: 'marc',
      startAt: at(8, 14),
      endAt: at(9, 23, 59),
      status: 'reserved',
      notes: 'Buvette et espace PMR.',
      createdAt: at(-2, 10),
      resourceName: 'Chaises pliantes',
      eventName: 'Concert de soutien — Collectif Grand Mix',
    });
    addReservation({
      resourceId: rCamion,
      quantity: 1,
      eventId: e2.id,
      by: 'marc',
      startAt: at(-1, 9),
      endAt: at(2, 18),
      status: 'checked_out',
      notes: 'Transport du matériel de la Halle vers le Théâtre du Pont.',
      createdAt: at(-1, 8, 30),
      resourceName: 'Camionnette utilitaire',
      eventName: 'Concert de soutien — Collectif Grand Mix',
    });
    addReservation({
      resourceId: rVideo,
      quantity: 1,
      eventId: e3.id,
      by: 'ines',
      startAt: at(2, 9),
      endAt: at(4, 12),
      status: 'reserved',
      notes: 'Projection des modèles de fresque.',
      createdAt: at(-1, 16),
      resourceName: 'Vidéoprojecteur Full HD',
      eventName: 'Atelier fresque collective',
    });

    // ------------------------------ Annonces ------------------------------
    const addAnnouncement = (title: string, body: string, author: UserKey, pinned: boolean, createdAt: string) => {
      const result = db
        .prepare('INSERT INTO announcements (title, body, author_id, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(title, body, users[author].id, pinned ? 1 : 0, createdAt, createdAt);
      const id = Number(result.lastInsertRowid);
      log(author, 'announcement.published', `${users[author].name} a publié l’annonce « ${title} »`, createdAt, {
        entityType: 'announcement',
        entityId: id,
      });
      return id;
    };
    const a1 = addAnnouncement(
      'Bienvenue sur l’espace de gestion du collectif',
      'Tous les événements, tâches, documents et échanges du collectif sont désormais centralisés ici. Pensez à compléter votre profil et à consulter régulièrement vos notifications.',
      'camille',
      true,
      at(-12, 9),
    );
    const a2 = addAnnouncement(
      'Appel à bénévoles — Festival Les Traversées',
      'Nous recherchons 24 bénévoles pour l’accueil, le bar et la logistique les 2 jours du festival. Merci de vous rapprocher de Thomas ou de vous inscrire auprès de l’équipe d’organisation avant vendredi.',
      'sofia',
      true,
      at(-2, 10),
    );
    const a3 = addAnnouncement(
      'Clôture des notes de frais 2026',
      'Les justificatifs et notes de frais de l’année doivent être transmis avant le 20 décembre. Déposez vos factures dans l’onglet Finances de l’événement concerné.',
      'camille',
      false,
      at(-1, 9, 30),
    );

    // ------------------------------ Messagerie ------------------------------
    const directPair: UserKey[] = ['camille', 'sofia'];
    directPair.sort();
    const [keyA, keyB] = directPair;
    const directId = Number(
      db
        .prepare('INSERT INTO conversations (title, is_group, direct_key, created_by, created_at, updated_at) VALUES (NULL, 0, ?, ?, ?, ?)')
        .run(`${users[keyA].id}:${users[keyB].id}`, users.camille.id, at(-3, 9), minutesAgo(45)).lastInsertRowid,
    );
    const addConvMember = (convId: number, key: UserKey, lastReadAt: string | null) => {
      db.prepare('INSERT INTO conversation_members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, ?, ?)').run(
        convId,
        users[key].id,
        lastReadAt,
        at(-30, 9),
      );
    };
    addConvMember(directId, 'camille', at(-1, 9));
    addConvMember(directId, 'sofia', nowIso);
    const addMessage = (convId: number, sender: UserKey, body: string, createdAt: string, mentioned: UserKey[] = []) => {
      const id = Number(
        db
          .prepare('INSERT INTO messages (conversation_id, sender_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(convId, users[sender].id, body, createdAt, createdAt).lastInsertRowid,
      );
      for (const key of mentioned) db.prepare('INSERT OR IGNORE INTO message_mentions (message_id, user_id) VALUES (?, ?)').run(id, users[key].id);
      return { id, body };
    };
    addMessage(directId, 'camille', 'Bonjour Sofia, où en est-on sur le dossier de sécurité du festival ?', at(-2, 9));
    addMessage(directId, 'sofia', 'Thomas finalise le dossier avec la mairie. Je te tiens au courant demain.', at(-2, 9, 15));
    const lastDirect = addMessage(
      directId,
      'sofia',
      'Le point budgétaire est prêt pour le festival. Tu peux jeter un œil quand tu veux.',
      minutesAgo(45),
    );

    const groupId = Number(
      db
        .prepare('INSERT INTO conversations (title, is_group, direct_key, created_by, created_at, updated_at) VALUES (?, 1, NULL, ?, ?, ?)')
        .run('Équipe Festival Les Traversées', users.sofia.id, at(-25, 9), minutesAgo(120)).lastInsertRowid,
    );
    addConvMember(groupId, 'camille', at(-1, 17, 30));
    addConvMember(groupId, 'sofia', at(-2, 10, 30));
    addConvMember(groupId, 'thomas', at(-2, 10, 25));
    addConvMember(groupId, 'lina', at(-1, 17, 5));
    addConvMember(groupId, 'marc', nowIso);
    addMessage(
      groupId,
      'sofia',
      `Rappel : point d’organisation jeudi 18 h en visio. ${mention('thomas')} merci de préparer le point sécurité.`,
      at(-2, 10),
      ['thomas'],
    );
    addMessage(groupId, 'thomas', 'C’est noté, je partage le plan mis à jour avant la réunion.', at(-2, 10, 20));
    addMessage(groupId, 'lina', 'Les visuels de l’affiche sont validés, la billetterie passe en ligne demain.', at(-1, 17));
    const lastGroup = addMessage(groupId, 'marc', 'La fiche technique est presque prête, il reste à confirmer les horaires de montage.', minutesAgo(120));
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(lastGroup.id ? minutesAgo(120) : nowIso, groupId);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(minutesAgo(45), directId);
    void lastDirect;

    // ------------------------------ Notifications ------------------------------
    const addNotification = (
      key: UserKey,
      type: string,
      title: string,
      body: string,
      link: string,
      read: boolean,
      createdAt: string,
    ) => {
      db.prepare('INSERT INTO notifications (user_id, type, title, body, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        users[key].id,
        type,
        title,
        body,
        link,
        read ? 1 : 0,
        createdAt,
      );
    };
    addNotification('camille', 'announcement', `Annonce : Bienvenue sur l’espace de gestion du collectif`, 'Tous les événements, tâches, documents et échanges du collectif sont désormais centralisés ici.', '/annonces', true, at(-12, 9));
    addNotification('camille', 'announcement', `Annonce : Clôture des notes de frais 2026`, 'Les justificatifs et notes de frais de l’année doivent être transmis avant le 20 décembre.', '/annonces', false, at(-1, 9, 30));
    addNotification('camille', 'mention', 'Sofia Benali vous a mentionné', 'Point logistique jeudi à 18 h… peux-tu valider l’enveloppe technique lors du point budgétaire ?', `/evenements/${e1.id}?tab=echanges`, false, at(-1, 14));
    addNotification('camille', 'message', 'Nouveau message de Sofia Benali', 'Le point budgétaire est prêt pour le festival. Tu peux jeter un œil quand tu veux.', `/messagerie?c=${directId}`, false, minutesAgo(45));
    addNotification('camille', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Définir le budget prévisionnel du marché ».', `/taches?task=${t22.id}`, false, at(-4, 10));
    addNotification('camille', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Repérer les artisans exposants ».', `/taches?task=${t23.id}`, false, at(-3, 11));

    addNotification('sofia', 'comment', 'Nouveau commentaire sur un événement', 'Thomas Moreau a commenté l’événement « Festival Les Traversées » : Oui, je l’ai relu ce matin…', `/evenements/${e1.id}?tab=echanges`, false, at(-1, 16));
    addNotification('sofia', 'task_updated', 'Tâche mise à jour', 'Lina Dubois a modifié « Rédiger le dossier de presse » (statut (Terminé)).', `/taches?task=${t7.id}`, true, at(-11, 15));
    addNotification('sofia', 'mention', 'Lina Dubois vous a mentionné', 'Le visuel est validé, je publie l’affiche demain matin.', `/taches?task=${t12.id}`, false, minutesAgo(50));

    addNotification('thomas', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Finaliser le dossier de sécurité avec la mairie ».', `/taches?task=${t2.id}`, false, at(-20, 10));
    addNotification('thomas', 'mention', 'Sofia Benali vous a mentionné', 'Point logistique jeudi à 18 h. peux-tu apporter le plan de sécurité mis à jour ?', `/taches?task=${t2.id}`, false, at(-1, 11));
    addNotification('thomas', 'mention', 'Sofia Benali vous a mentionné', 'Rappel : point d’organisation jeudi 18 h en visio. merci de préparer le point sécurité.', `/messagerie?c=${groupId}`, false, at(-2, 10));
    addNotification('thomas', 'announcement', 'Annonce : Appel à bénévoles — Festival Les Traversées', 'Nous recherchons 24 bénévoles pour l’accueil, le bar et la logistique les 2 jours du festival.', '/annonces', true, at(-2, 10));

    addNotification('lina', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Imprimer les supports de communication ».', `/taches?task=${t6.id}`, false, at(-6, 16));
    addNotification('lina', 'message', 'Nouveau message dans « Équipe Festival Les Traversées »', 'La fiche technique est presque prête, il reste à confirmer les horaires de montage.', `/messagerie?c=${groupId}`, false, minutesAgo(120));
    addNotification('lina', 'announcement', 'Annonce : Appel à bénévoles — Festival Les Traversées', 'Nous recherchons 24 bénévoles pour l’accueil, le bar et la logistique les 2 jours du festival.', '/annonces', true, at(-2, 10));

    addNotification('ines', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Briefing et accueil des bénévoles ».', `/taches?task=${t9.id}`, false, at(-3, 15));
    addNotification('ines', 'event_team', 'Ajout à une équipe événement', 'Vous avez été ajouté à l’équipe de « Festival Les Traversées ».', `/evenements/${e1.id}`, true, at(-64, 10));

    addNotification('marc', 'task_assigned', 'Nouvelle tâche attribuée', 'Sofia Benali vous a attribué « Installer la régie son & lumière ».', `/taches?task=${t8.id}`, false, at(-4, 11));
    addNotification('marc', 'task_updated', 'Tâche mise à jour', 'Sofia Benali a modifié « Confirmer les prestataires techniques (son & lumière) » (statut (En relecture)).', `/taches?task=${t4.id}`, false, at(-2, 9));

    addNotification('nadia', 'event_manager', 'Responsabilité d’événement', 'Vous êtes responsable principal de « Concert de soutien — Collectif Grand Mix ».', `/evenements/${e2.id}`, false, at(-29, 11));
    addNotification('nadia', 'comment', 'Nouveau commentaire sur un événement', 'Lina Dubois a commenté le concert : Le visuel est validé…', `/evenements/${e2.id}?tab=echanges`, false, minutesAgo(50));
    addNotification('nadia', 'announcement', 'Annonce : Clôture des notes de frais 2026', 'Les justificatifs et notes de frais de l’année doivent être transmis avant le 20 décembre.', '/annonces', false, at(-1, 9, 30));

    // Références conservées pour la lisibilité.
    void [a1, a2, a3, rLyres, rBarrieres];
  })();
}

export const _seedInternals = { dateOnly, DAY };
