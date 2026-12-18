import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth';
import { ensureDataDirs, getConfig } from './config';
import { getDb } from './db';
import { DEFAULT_TASK_STATUSES } from '../shared/permissions';
import { NOCTRA_MEMBERS } from './noctra-members';

const DAY = 24 * 3600 * 1000;

type SeedResult = { created: boolean; adminEmail?: string; generatedPassword?: string };

function ensureStatuses(now: string): number[] {
  const db = getDb();
  return DEFAULT_TASK_STATUSES.map((status) => {
    const existing = db.prepare('SELECT id FROM task_statuses WHERE name = ? COLLATE NOCASE').get(status.name) as { id: number } | undefined;
    if (existing) return existing.id;
    const result = db
      .prepare('INSERT INTO task_statuses (name, color, position, is_done, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(status.name, status.color, status.position, status.isDone ? 1 : 0, status.position === 0 ? 1 : 0, now, now);
    return Number(result.lastInsertRowid);
  });
}

export async function ensureSeeded(forceDemo = false): Promise<SeedResult> {
  const db = getDb();
  const config = ensureDataDirs();
  const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
  if (userCount > 0) return { created: false };

  if (config.demoMode || forceDemo) {
    await seedDemoData();
    return { created: true };
  }

  // Installation réelle : un premier compte, les autres sont ajoutés depuis la page Équipe
  // (ou avec « npm run members -- fichier.json »).
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@noctra.local').toLowerCase();
  const provided = process.env.ADMIN_PASSWORD;
  const generatedPassword = provided ? undefined : crypto.randomBytes(12).toString('base64url');
  const hash = await hashPassword(provided || generatedPassword!);
  const now = new Date().toISOString();
  db.transaction(() => {
    ensureStatuses(now);
    db.prepare(
      `INSERT INTO users (email, password_hash, first_name, last_name, status, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, '', 'active', ?, ?, ?)`,
    ).run(adminEmail, hash, process.env.ADMIN_FIRST_NAME || 'Admin', provided ? 0 : 1, now, now);
  })();
  console.log(`[noctra] Premier compte créé : ${adminEmail}`);
  if (generatedPassword) console.log(`[noctra] Mot de passe initial (à changer à la première connexion) : ${generatedPassword}`);
  return { created: true, adminEmail, generatedPassword };
}

/** Données d’exemple : les prénoms et responsabilités sont ceux de NOCTRA, tout le reste est inventé. */
export async function seedDemoData(): Promise<void> {
  const db = getDb();
  ensureDataDirs();
  const now = new Date();
  const stamp = now.toISOString();
  const at = (days: number, hour = 10, minute = 0): string => {
    const d = new Date(now.getTime() + days * DAY);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };
  const day = (days: number) => at(days, 12).slice(0, 10);
  const hash = await hashPassword('Noctra123!');
  const insert = (table: string, row: Record<string, unknown>): number => {
    const keys = Object.keys(row);
    return Number(
      db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]))
        .lastInsertRowid,
    );
  };
  const times = { created_at: stamp, updated_at: stamp };

  db.transaction(() => {
    const [todo, doing] = ensureStatuses(stamp);
    const u: Record<string, number> = {};
    for (const member of NOCTRA_MEMBERS) {
      u[member.firstName] = insert('users', {
        email: `${member.firstName.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@noctra.test`,
        password_hash: hash,
        first_name: member.firstName,
        last_name: '',
        title: member.title,
        status: 'active',
        ...times,
      });
      member.responsibilities.forEach((r, position) =>
        insert('responsibilities', { user_id: u[member.firstName], label: r.label, is_support: r.isSupport ? 1 : 0, position }),
      );
    }

    const fiche = (name: string, category: string, extra: Record<string, unknown> = {}) =>
      insert('fiches', { name, kind: 'organisation', categories: JSON.stringify([category]), ...times, ...extra });
    const lieu = fiche('Exemple — La Halle', 'lieu', { address: 'Rue d’exemple 1, Suisse', capacity: 300, notes: 'Fiche fictive de démonstration.' });
    const dj1 = fiche('Exemple — DJ Alpha', 'artiste', { kind: 'person', instagram: '@exemple.alpha', email: 'alpha@exemple.test', notes: 'Fiche fictive.' });
    const dj2 = fiche('Exemple — DJ Beta', 'artiste', { kind: 'person', soundcloud: 'https://soundcloud.com/exemple', notes: 'Fiche fictive.' });
    const sono = fiche('Exemple — Location Son', 'prestataire', { email: 'sono@exemple.test', role_title: 'Sonorisation' });
    const sponsor = fiche('Exemple — Boisson locale', 'sponsor', { email: 'contact@exemple.test' });
    insert('fiche_exchanges', { fiche_id: dj1, author_id: u.Soso, happened_on: day(-6), channel: 'message', summary: 'Exemple : disponible à la date, attend une proposition de cachet.', created_at: stamp });
    insert('fiche_exchanges', { fiche_id: lieu, author_id: u.Abdi, happened_on: day(-12), channel: 'rencontre', summary: 'Exemple : visite faite, horaires à confirmer.', created_at: stamp });

    const event = (name: string, from: number, status: string, manager: number, place: number | null) =>
      insert('events', {
        name, description: 'Événement fictif de démonstration.', location: '', place_id: place,
        start_at: at(from, 22), end_at: at(from + 1, 4), status, manager_id: manager, created_by: manager, ...times,
      });
    const night = event('Exemple — Soirée de lancement', 38, 'planned', u.Julien, lieu);
    event('Exemple — Open air', 140, 'draft', u.Jade, null);
    for (const name of ['Julien', 'Jade', 'Marine', 'Soso', 'Abdi', 'Jelko', 'Hugo', 'Thibaut']) {
      insert('event_team', { event_id: night, user_id: u[name], team_role: NOCTRA_MEMBERS.find((m) => m.firstName === name)!.title, added_at: stamp });
    }
    const phases = ['Préparation', 'Jour J', 'Bilan'].map((name, position) => insert('event_phases', { event_id: night, name, position, ...times }));

    const link = (ficheId: number, role: string, status: string, extra: Record<string, unknown> = {}) =>
      insert('event_fiches', { event_id: night, fiche_id: ficheId, role, status, created_at: stamp, ...extra });
    link(dj1, 'artiste', 'contacte', { fee_cents: 40000, set_start: at(38, 23), set_end: at(39, 1) });
    link(dj2, 'artiste', 'confirme', { fee_cents: 30000, set_start: at(39, 1), set_end: at(39, 3) });
    link(sono, 'prestataire', 'envisage');
    link(sponsor, 'sponsor', 'envisage');

    const task = (title: string, who: string[], domain: string, due: number, priority = 'medium', status = todo, subs: string[] = []) => {
      const id = insert('tasks', {
        title, event_id: night, phase_id: phases[0], status_id: status, priority, domain, due_date: day(due), created_by: u.Julien, ...times,
      });
      for (const name of who) insert('task_assignees', { task_id: id, user_id: u[name], assigned_at: stamp });
      subs.forEach((s, position) => insert('subtasks', { task_id: id, title: s, is_done: position === 0 ? 1 : 0, position, created_at: stamp }));
    };
    task('Exemple : valider le budget de la soirée', ['Julien'], 'finances', 6, 'high');
    task('Exemple : préparer la réunion d’équipe', ['Jade'], 'general', 3);
    task('Exemple : faire le point sur les autorisations', ['Jade'], 'general', 10, 'high', doing);
    task('Exemple : prévoir la captation photo et vidéo', ['Jelko'], 'photo_video', 20);
    task('Exemple : annoncer la soirée sur les réseaux', ['Marine'], 'communication', 8, 'high', doing, ['Visuel', 'Texte', 'Programmation de la publication']);
    task('Exemple : choisir les articles de merch', ['Hugo'], 'merch', 12);
    task('Exemple : proposer des artistes', ['Hugo'], 'programmation', 9);
    task('Exemple : confirmer le booking du DJ principal', ['Thibaut'], 'programmation', 5, 'urgent');
    task('Exemple : contacter deux DJs de la région', ['Soso'], 'programmation', 7);
    task('Exemple : réserver le matériel son', ['Abdi'], 'logistique', 14);
    task('Exemple : visiter le lieu et relever les contraintes', ['Abdi'], 'logistique', -2, 'high');

    for (const [category, cents] of [['Lieu', 80000], ['Artistes', 70000], ['Technique', 90000], ['Communication', 20000]] as const) {
      insert('budget_items', { event_id: night, category, label: '', planned_cents: cents, ...times });
    }
    insert('finance_entries', { event_id: night, kind: 'expense', category: 'Lieu', label: 'Exemple : acompte de la salle', amount_cents: 40000, entry_date: day(-5), payment_status: 'paid', paid_at: stamp, payment_method: 'transfer', created_by: u.Abdi, ...times });
    insert('finance_entries', { event_id: night, kind: 'expense', category: 'Communication', label: 'Exemple : impression d’affiches', amount_cents: 12000, entry_date: day(-1), due_date: day(20), payment_status: 'pending', created_by: u.Marine, ...times });

    const pub = (title: string, network: string, when: number, status: string) =>
      insert('publications', { event_id: night, title, network, publish_on: day(when), status, owner_id: u.Marine, ...times });
    pub('Exemple : annonce de la date', 'instagram', 4, 'pret');
    pub('Exemple : dévoilement du line-up', 'instagram', 15, 'a_preparer');
    pub('Exemple : teaser vidéo', 'tiktok', 22, 'a_preparer');

    const idea = (title: string, description: string, category: string, author: number, voters: string[]) => {
      const id = insert('ideas', { title, description, category, author_id: author, ...times });
      for (const name of voters) db.prepare('INSERT INTO idea_votes (idea_id, user_id) VALUES (?, ?)').run(id, u[name]);
      return id;
    };
    const first = idea('Exemple : soirée en lumière rouge uniquement', 'Une nuit avec un seul univers visuel.', 'concept', u.Esteban, ['Marine', 'Jelko']);
    idea('Exemple : collaboration avec un autre collectif', 'Partager un line-up et les frais.', 'collaboration', u['Léo'], ['Julien']);
    insert('idea_comments', { idea_id: first, author_id: u.Jelko, body: 'Exemple : intéressant aussi pour les photos.', created_at: stamp });
    insert('meetings', { title: 'Exemple : réunion du collectif', start_at: at(3, 19), location: 'À définir', notes: '', event_id: night, created_by: u.Jade, ...times });

    insert('announcements', { title: 'Bienvenue sur l’espace NOCTRA', body: 'Ceci est une démonstration : toutes les données marquées « Exemple » sont fictives.', author_id: u.Julien, pinned: 1, ...times });
    insert('resources', { name: 'Exemple — Contrôleur DJ', category: 'sound', quantity_total: 1, storage_location: 'À renseigner', ...times });
    // Quelques fichiers d’exemple pour que l’explorateur ne soit pas vide.
    const { uploadsDir } = getConfig();
    fs.mkdirSync(uploadsDir, { recursive: true });
    const addDoc = (title: string, category: string, name: string, mime: string, content: string) => {
      const stored = `${crypto.randomUUID()}${path.extname(name)}`;
      fs.writeFileSync(path.join(uploadsDir, stored), content);
      const fileId = insert('files', { original_name: name, stored_name: stored, mime_type: mime, size: Buffer.byteLength(content), uploaded_by: u.Jelko, created_at: stamp });
      insert('library_documents', { title, description: '', category, file_id: fileId, uploaded_by: u.Jelko, ...times });
    };
    addDoc(
      'Exemple — affiche',
      'visual',
      'exemple-affiche.svg',
      'image/svg+xml',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e2bd76"/><stop offset="1" stop-color="#9fd8e8"/></linearGradient></defs><rect width="300" height="400" fill="#07090c"/><circle cx="150" cy="170" r="90" fill="none" stroke="url(#g)" stroke-width="18"/><text x="150" y="335" fill="#f1e2c2" font-family="Georgia,serif" font-size="34" text-anchor="middle" letter-spacing="4">NØCTRA</text></svg>',
    );
    addDoc('Exemple — contrat DJ', 'contract', 'exemple-contrat-dj.txt', 'text/plain', 'Exemple de contrat fictif.');
    addDoc('Exemple — plan de salle', 'plan', 'exemple-plan.txt', 'text/plain', 'Exemple de plan fictif.');
    insert('activity_logs', { actor_id: null, action: 'system.initialized', entity_type: 'system', summary: 'Initialisation de la démonstration NOCTRA', created_at: stamp });
  })();
}
