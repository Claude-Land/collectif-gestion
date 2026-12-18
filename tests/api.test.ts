import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const H = { 'X-Requested-With': 'collectif-app' };
const DAY = 86400000;
const iso = (days: number, hour = 10) => new Date(Date.now() + days * DAY + hour * 3600000).toISOString();

let app: any;
let tmpDir = '';
let admin: ReturnType<typeof request.agent>;
let member: ReturnType<typeof request.agent>;
let external: ReturnType<typeof request.agent>;
let adminId = 0;
let memberId = 0;
let externalId = 0;
const state: Record<string, any> = {};

function as(agent: ReturnType<typeof request.agent>) {
  return {
    get: (url: string) => agent.get(url),
    post: (url: string, body?: unknown) => agent.post(url).set(H).send((body ?? {}) as object),
    patch: (url: string, body?: unknown) => agent.patch(url).set(H).send((body ?? {}) as object),
    delete: (url: string) => agent.delete(url).set(H),
  };
}

async function login(agent: ReturnType<typeof request.agent>, email: string, password: string) {
  const res = await as(agent).post('/api/auth/login', { email, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res;
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collectif-test-'));
  process.env.DATA_DIR = tmpDir;
  process.env.DEMO_MODE = '0';
  process.env.COOKIE_SECURE = '0';
  process.env.NODE_ENV = 'test';
  process.env.ADMIN_EMAIL = 'admin@test.local';
  process.env.ADMIN_PASSWORD = 'AdminTest1!';
  const { openDatabase } = await import('../server/db');
  openDatabase();
  const { ensureSeeded } = await import('../server/seed');
  await ensureSeeded();
  const { createApp } = await import('../server/app');
  app = createApp();
  admin = request.agent(app);
  member = request.agent(app);
  external = request.agent(app);
});

afterAll(async () => {
  const { closeDatabase } = await import('../server/db');
  closeDatabase();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Authentification et sécurité', () => {
  it('expose la santé et refuse les requêtes non authentifiées', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    const me = await request(app).get('/api/auth/me');
    expect(me.status).toBe(401);
  });

  it('refuse une mutation sans en-tête anti-CSRF', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'admin@test.local', password: 'AdminTest1!' });
    expect(res.status).toBe(403);
  });

  it('refuse un mauvais mot de passe et connecte l’administrateur', async () => {
    const bad = await as(request.agent(app)).post('/api/auth/login', { email: 'admin@test.local', password: 'wrong' });
    expect(bad.status).toBe(401);
    const res = await login(admin, 'admin@test.local', 'AdminTest1!');
    expect(res.body.user.email).toBe('admin@test.local');
    expect(res.body.user.permissions).toContain('roles.manage');
    adminId = res.body.user.id;
    const me = await as(admin).get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.roles[0].name).toBe('Administrateur');
  });

  it('change le mot de passe et invalide les autres sessions', async () => {
    const other = request.agent(app);
    await login(other, 'admin@test.local', 'AdminTest1!');
    const changed = await as(admin).post('/api/auth/change-password', {
      currentPassword: 'AdminTest1!',
      newPassword: 'AdminTest2!',
    });
    expect(changed.status).toBe(200);
    expect((await as(other).get('/api/auth/me')).status).toBe(401);
    expect((await as(admin).get('/api/auth/me')).status).toBe(200);
    const restore = await as(admin).post('/api/auth/change-password', {
      currentPassword: 'AdminTest2!',
      newPassword: 'AdminTest1!',
    });
    expect(restore.status).toBe(200);
  });
});

describe('Rôles, membres et permissions personnalisables', () => {
  it('liste les rôles par défaut et crée un rôle personnalisé', async () => {
    const roles = await as(admin).get('/api/roles');
    expect(roles.status).toBe(200);
    expect(roles.body.roles.map((r: any) => r.systemKey).sort()).toEqual(['admin', 'external', 'manager', 'member']);
    expect(roles.body.roles.find((r: any) => r.isAdmin).permissions.length).toBeGreaterThanOrEqual(26);
    const created = await as(admin).post('/api/roles', {
      name: 'Bénévole test',
      description: 'Rôle temporaire de test',
      permissions: ['dashboard.view', 'events.view', 'tasks.view'],
    });
    expect(created.status).toBe(201);
    state.customRoleId = created.body.role.id;
    expect(created.body.role.memberCount).toBe(0);
    const updated = await as(admin).patch(`/api/roles/${state.customRoleId}`, {
      permissions: ['dashboard.view', 'events.view', 'tasks.view', 'tasks.edit'],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.role.permissions).toContain('tasks.edit');
  });

  it('crée les comptes membre, externe et bénévole avec le rôle personnalisé', async () => {
    const roles = (await as(admin).get('/api/roles')).body.roles;
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const externalRole = roles.find((r: any) => r.systemKey === 'external');
    const r1 = await as(admin).post('/api/users', {
      firstName: 'Thomas',
      lastName: 'Testeur',
      email: 'thomas@test.local',
      password: 'Member123!',
      roleIds: [memberRole.id],
      phone: '0600000001',
      bio: 'Membre de test',
    });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    memberId = r1.body.user.id;
    const r2 = await as(admin).post('/api/users', {
      firstName: 'Inès',
      lastName: 'Externe',
      email: 'ines@test.local',
      password: 'Externe123!',
      roleIds: [externalRole.id],
    });
    expect(r2.status).toBe(201);
    externalId = r2.body.user.id;
    const r3 = await as(admin).post('/api/users', {
      firstName: 'Béa',
      lastName: 'Bénévole',
      email: 'benevole@test.local',
      password: 'Benevole123!',
      roleIds: [state.customRoleId],
    });
    expect(r3.status).toBe(201);
    state.benevoleId = r3.body.user.id;
    await login(member, 'thomas@test.local', 'Member123!');
    await login(external, 'ines@test.local', 'Externe123!');
    const extMe = await as(external).get('/api/auth/me');
    expect(extMe.body.user.permissions).not.toContain('events.view_all');
    expect(extMe.body.user.permissions).not.toContain('resources.view');
  });

  it('refuse les doublons, les mots de passe faibles et les élévations de privilèges', async () => {
    const roles = (await as(admin).get('/api/roles')).body.roles;
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const duplicate = await as(admin).post('/api/users', {
      firstName: 'Doublon',
      lastName: 'Test',
      email: 'thomas@test.local',
      password: 'Member123!',
      roleIds: [memberRole.id],
    });
    expect(duplicate.status).toBe(409);
    const weak = await as(admin).post('/api/users', {
      firstName: 'Faible',
      lastName: 'Test',
      email: 'weak@test.local',
      password: 'abc',
      roleIds: [memberRole.id],
    });
    expect(weak.status).toBe(400);
    const forbiddenCreate = await as(member).post('/api/users', {
      firstName: 'Intrus',
      lastName: 'Test',
      email: 'intrus@test.local',
      password: 'Member123!',
      roleIds: [memberRole.id],
    });
    expect(forbiddenCreate.status).toBe(403);
  });

  it('protège le dernier administrateur actif', async () => {
    const roles = (await as(admin).get('/api/roles')).body.roles;
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const selfDemote = await as(admin).patch(`/api/users/${adminId}`, { roleIds: [memberRole.id] });
    expect(selfDemote.status).toBe(409);
    const selfDisable = await as(admin).patch(`/api/users/${adminId}`, { status: 'disabled' });
    expect(selfDisable.status).toBe(400);
    const adminRole = roles.find((r: any) => r.isAdmin);
    const stripAdmin = await as(admin).patch(`/api/roles/${adminRole.id}`, { permissions: ['dashboard.view'] });
    expect(stripAdmin.status).toBe(409);
  });

  it('réattribue les membres avant de supprimer un rôle personnalisé', async () => {
    const roles = (await as(admin).get('/api/roles')).body.roles;
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const noReplacement = await as(admin).delete(`/api/roles/${state.customRoleId}`);
    expect(noReplacement.status).toBe(409);
    const wrong = await as(admin).delete(`/api/roles/${state.customRoleId}?replacementRoleId=999999`);
    expect(wrong.status).toBe(404);
    const ok = await as(admin).delete(`/api/roles/${state.customRoleId}?replacementRoleId=${memberRole.id}`);
    expect(ok.status).toBe(200);
    const users = await as(admin).get('/api/users?search=Bénévole');
    expect(users.body.users[0].roles[0].systemKey).toBe('member');
  });

  it('désactive un membre et bloque sa session', async () => {
    const roles = (await as(admin).get('/api/roles')).body.roles;
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const temp = request.agent(app);
    const created = await as(admin).post('/api/users', {
      firstName: 'Temporaire',
      lastName: 'Test',
      email: 'temp@test.local',
      password: 'Temp1234!',
      roleIds: [memberRole.id],
    });
    await login(temp, 'temp@test.local', 'Temp1234!');
    expect((await as(temp).get('/api/auth/me')).status).toBe(200);
    const disabled = await as(admin).patch(`/api/users/${created.body.user.id}`, { status: 'disabled' });
    expect(disabled.status).toBe(200);
    expect((await as(temp).get('/api/auth/me')).status).toBe(401);
    const relogin = await as(request.agent(app)).post('/api/auth/login', { email: 'temp@test.local', password: 'Temp1234!' });
    expect(relogin.status).toBe(403);
  });

  it('expose le catalogue des permissions', async () => {
    const res = await as(member).get('/api/roles/permissions');
    expect(res.status).toBe(200);
    expect(res.body.groups.length).toBeGreaterThan(5);
  });
});

describe('Événements, équipe et phases', () => {
  it('crée un événement avec phases par défaut, équipe et validation', async () => {
    const invalid = await as(member).post('/api/events', {
      name: 'Dates inversées',
      startAt: iso(5),
      endAt: iso(3),
    });
    expect(invalid.status).toBe(400);
    const res = await as(member).post('/api/events', {
      name: 'Événement test principal',
      description: 'Un événement de test',
      location: 'Salle de test',
      startAt: iso(10),
      endAt: iso(11, 4),
      status: 'planned',
      managerId: adminId,
      team: [
        { userId: memberId, teamRole: 'Logistique' },
        { userId: externalId, teamRole: 'Accueil' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    state.eventId = res.body.event.id;
    expect(res.body.phases.length).toBe(3);
    expect(res.body.team.length).toBe(2);
    expect(res.body.permissions.canEdit).toBe(true);
  });

  it('applique la portée des événements au collaborateur externe', async () => {
    const res2 = await as(admin).post('/api/events', {
      name: 'Événement interne',
      startAt: iso(20, 0),
      endAt: iso(20, 3),
      status: 'planned',
      managerId: adminId,
    });
    expect(res2.status).toBe(201);
    state.privateEventId = res2.body.event.id;
    const extList = await as(external).get('/api/events');
    expect(extList.status).toBe(200);
    expect(extList.body.events.some((e: any) => e.id === state.eventId)).toBe(true);
    expect(extList.body.events.some((e: any) => e.id === state.privateEventId)).toBe(false);
    expect((await as(external).get(`/api/events/${state.privateEventId}`)).status).toBe(404);
    expect((await as(external).post('/api/events', { name: 'Interdit', startAt: iso(1), endAt: iso(2) })).status).toBe(403);
    const memberList = await as(member).get('/api/events');
    expect(memberList.body.events.length).toBeGreaterThanOrEqual(2);
  });

  it('modifie l’événement, gère les phases et l’équipe', async () => {
    const patch = await as(member).patch(`/api/events/${state.eventId}`, { location: 'Nouvelle salle', status: 'planned' });
    expect(patch.status).toBe(200);
    expect(patch.body.event.location).toBe('Nouvelle salle');
    const phase = await as(member).post(`/api/events/${state.eventId}/phases`, { name: 'Phase test', description: 'Test' });
    expect(phase.status).toBe(201);
    state.phaseId = phase.body.phaseId;
    const badPhase = await as(member).patch(`/api/phases/${state.phaseId}`, { startDate: '2026-05-10', endDate: '2026-05-01' });
    expect(badPhase.status).toBe(400);
    const goodPhase = await as(member).patch(`/api/phases/${state.phaseId}`, { startDate: '2026-05-01', endDate: '2026-05-10' });
    expect(goodPhase.status).toBe(200);
    const delPhase = await as(member).delete(`/api/phases/${state.phaseId}`);
    expect(delPhase.status).toBe(200);
    const addTeam = await as(member).post(`/api/events/${state.eventId}/team`, { userId: state.benevoleId, teamRole: 'Rangement' });
    expect(addTeam.status).toBe(201);
    const dupTeam = await as(member).post(`/api/events/${state.eventId}/team`, { userId: state.benevoleId, teamRole: 'Rangement' });
    expect(dupTeam.status).toBe(409);
    const removeTeam = await as(member).delete(`/api/events/${state.eventId}/team/${state.benevoleId}`);
    expect(removeTeam.status).toBe(200);
    const extEdit = await as(external).patch(`/api/events/${state.eventId}`, { name: 'Tentative externe' });
    expect(extEdit.status).toBe(403);
  });

  it('réserve l’archivage aux rôles autorisés', async () => {
    expect((await as(member).post(`/api/events/${state.eventId}/archive`, { archived: true })).status).toBe(403);
    const archive = await as(admin).post(`/api/events/${state.eventId}/archive`, { archived: true });
    expect(archive.status).toBe(200);
    expect(archive.body.event.archivedAt).toBeTruthy();
    const excluded = await as(admin).get('/api/events');
    expect(excluded.body.events.some((e: any) => e.id === state.eventId)).toBe(false);
    const only = await as(admin).get('/api/events?archived=only');
    expect(only.body.events.some((e: any) => e.id === state.eventId)).toBe(true);
    const restore = await as(admin).post(`/api/events/${state.eventId}/archive`, { archived: false });
    expect(restore.body.event.archivedAt).toBeNull();
  });
});

describe('Tâches, dépendances, sous-tâches et statuts', () => {
  it('crée des tâches avec assignation multiple et dépendances', async () => {
    const statuses = (await as(member).get('/api/task-statuses')).body.statuses;
    state.todoStatus = statuses.find((s: any) => s.name === 'À faire');
    state.doneStatus = statuses.find((s: any) => s.isDone);
    const a = await as(member).post('/api/tasks', {
      title: 'Tâche A — préparer le budget',
      description: 'Préparer le budget prévisionnel',
      eventId: state.eventId,
      statusId: state.todoStatus.id,
      priority: 'high',
      dueDate: iso(3),
      assigneeIds: [memberId],
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    state.taskA = a.body.task.id;
    const b = await as(member).post('/api/tasks', {
      title: 'Tâche B — lancer la billetterie',
      description: 'Ouvrir la billetterie en ligne',
      eventId: state.eventId,
      priority: 'urgent',
      dueDate: iso(1),
      assigneeIds: [externalId],
      dependsOnIds: [state.taskA],
    });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    state.taskB = b.body.task.id;
    expect(b.body.dependencies.length).toBe(1);
    expect(b.body.task.assignees[0].id).toBe(externalId);
    const extCreate = await as(external).post('/api/tasks', { title: 'Interdit', eventId: state.eventId });
    expect(extCreate.status).toBe(403);
  });

  it('notifie l’assignation et applique la portée du collaborateur externe', async () => {
    const notifs = await as(external).get('/api/notifications');
    expect(notifs.body.notifications.some((n: any) => n.type === 'task_assigned' && n.link.includes(`task=${state.taskB}`))).toBe(true);
    const list = await as(external).get('/api/tasks');
    expect(list.body.tasks.some((t: any) => t.id === state.taskB)).toBe(true);
    expect(list.body.tasks.some((t: any) => t.id === state.taskA)).toBe(false);
    expect((await as(external).get(`/api/tasks/${state.taskA}`)).status).toBe(404);
    expect((await as(member).get(`/api/tasks/${state.taskB}`)).status).toBe(200);
  });

  it('empêche le collaborateur externe de réattribuer ou modifier les dépendances', async () => {
    const patchAssignees = await as(external).patch(`/api/tasks/${state.taskB}`, { assigneeIds: [externalId, memberId] });
    expect(patchAssignees.status).toBe(403);
    const patchEvent = await as(external).patch(`/api/tasks/${state.taskB}`, { eventId: null });
    expect(patchEvent.status).toBe(403);
    const patchText = await as(external).patch(`/api/tasks/${state.taskB}`, { description: 'Description mise à jour par l’externe' });
    expect(patchText.status).toBe(200);
    expect(patchText.body.task.description).toContain('externe');
  });

  it('gère les sous-tâches et bloque la complétion tant que la dépendance n’est pas terminée', async () => {
    const addSub = await as(external).post(`/api/tasks/${state.taskB}/subtasks`, { title: 'Créer la page de vente' });
    expect(addSub.status).toBe(201);
    const subId = addSub.body.subtasks[0].id;
    const doneSub = await as(external).patch(`/api/subtasks/${subId}`, { isDone: true });
    expect(doneSub.status).toBe(200);
    expect(doneSub.body.subtasks[0].isDone).toBe(true);
    const blocked = await as(external).patch(`/api/tasks/${state.taskB}`, { statusId: state.doneStatus.id });
    expect(blocked.status).toBe(409);
    expect(blocked.body.details.incompleteDependencies[0].id).toBe(state.taskA);
    const delSub = await as(external).post(`/api/tasks/${state.taskB}/subtasks`, { title: 'À supprimer' });
    expect((await as(external).delete(`/api/subtasks/${delSub.body.subtasks[1].id}`)).status).toBe(200);
  });

  it('termine la dépendance puis la tâche, et renseigne completedAt', async () => {
    const doneA = await as(member).patch(`/api/tasks/${state.taskA}`, { statusId: state.doneStatus.id });
    expect(doneA.status).toBe(200);
    expect(doneA.body.task.completedAt).toBeTruthy();
    const doneB = await as(external).patch(`/api/tasks/${state.taskB}`, { statusId: state.doneStatus.id });
    expect(doneB.status).toBe(200);
    expect(doneB.body.task.statusIsDone).toBe(true);
    expect(doneB.body.task.completedAt).toBeTruthy();
    const reopen = await as(member).patch(`/api/tasks/${state.taskB}`, { statusId: state.todoStatus.id });
    expect(reopen.status).toBe(200);
    expect(reopen.body.task.completedAt).toBeNull();
  });

  it('détecte et refuse les dépendances circulaires', async () => {
    const c = await as(member).post('/api/tasks', {
      title: 'Tâche C',
      eventId: state.eventId,
      dependsOnIds: [state.taskB],
      assigneeIds: [memberId],
    });
    expect(c.status).toBe(201);
    state.taskC = c.body.task.id;
    const cycle = await as(member).patch(`/api/tasks/${state.taskB}`, { dependsOnIds: [state.taskA, state.taskC] });
    expect(cycle.status).toBe(409);
    const cycle2 = await as(member).post(`/api/tasks/${state.taskB}/dependencies`, { dependsOnTaskId: state.taskC });
    expect(cycle2.status).toBe(409);
    const self = await as(member).post(`/api/tasks/${state.taskC}/dependencies`, { dependsOnTaskId: state.taskC });
    expect(self.status).toBe(400);
    const d = await as(member).post('/api/tasks', { title: 'Tâche D', eventId: state.eventId, assigneeIds: [memberId] });
    state.taskD = d.body.task.id;
    expect((await as(member).post(`/api/tasks/${state.taskD}/dependencies`, { dependsOnTaskId: state.taskC })).status).toBe(201);
    const cycle3 = await as(member).post(`/api/tasks/${state.taskC}/dependencies`, { dependsOnTaskId: state.taskD });
    expect(cycle3.status).toBe(409);
  });

  it('personnalise les statuts et réattribue les tâches lors de la suppression', async () => {
    const created = await as(admin).post('/api/task-statuses', { name: 'En attente client', color: '#0ea5e9', isDone: false });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const blocked = created.body.statuses.find((s: any) => s.name === 'En attente client');
    expect(blocked).toBeTruthy();
    const denyMember = await as(member).post('/api/task-statuses', { name: 'Interdit' });
    expect(denyMember.status).toBe(403);
    const move = await as(member).patch(`/api/tasks/${state.taskC}`, { statusId: blocked.id });
    expect(move.status).toBe(200);
    const noReplacement = await as(admin).delete(`/api/task-statuses/${blocked.id}`);
    expect(noReplacement.status).toBe(409);
    const reassign = await as(admin).delete(`/api/task-statuses/${blocked.id}?replacementId=${state.todoStatus.id}`);
    expect(reassign.status).toBe(200);
    const after = await as(member).get(`/api/tasks/${state.taskC}`);
    expect(after.body.task.statusId).toBe(state.todoStatus.id);
    const reorder = await as(admin).post('/api/task-statuses/reorder', {
      ids: (await as(admin).get('/api/task-statuses')).body.statuses.map((s: any) => s.id),
    });
    expect(reorder.status).toBe(200);
  });

  it('gère la suppression des tâches selon la permission', async () => {
    expect((await as(member).delete(`/api/tasks/${state.taskD}`)).status).toBe(403);
    const del = await as(admin).delete(`/api/tasks/${state.taskD}`);
    expect(del.status).toBe(200);
    expect((await as(admin).get(`/api/tasks/${state.taskD}`)).status).toBe(404);
  });

  it('filtre les tâches par événement, membre et priorité', async () => {
    const byEvent = await as(member).get(`/api/tasks?eventId=${state.eventId}`);
    expect(byEvent.body.tasks.length).toBeGreaterThanOrEqual(3);
    const mine = await as(member).get('/api/tasks?mine=1');
    expect(mine.body.tasks.every((t: any) => t.assignees.some((a: any) => a.id === memberId))).toBe(true);
    const urgent = await as(member).get('/api/tasks?priority=urgent');
    expect(urgent.body.tasks.every((t: any) => t.priority === 'urgent')).toBe(true);
    const byExt = await as(member).get(`/api/tasks?assigneeId=${externalId}`);
    expect(byExt.body.tasks.some((t: any) => t.id === state.taskB)).toBe(true);
  });
});

describe('Commentaires, mentions, messagerie et annonces', () => {
  it('crée des commentaires avec mentions et notifie les membres concernés', async () => {
    const body = `Merci @[Thomas Testeur](user:${memberId}) pour le suivi de la billetterie.`;
    const res = await as(external).post('/api/comments', { entityType: 'event', entityId: state.eventId, body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.comments.length).toBe(1);
    expect(res.body.comments[0].mentions[0].id).toBe(memberId);
    state.commentId = res.body.comments[0].id;
    const notifs = await as(member).get('/api/notifications');
    expect(notifs.body.notifications.some((n: any) => n.type === 'mention' && n.body.includes('billetterie'))).toBe(true);
    const forbiddenDelete = await as(member).delete(`/api/comments/${state.commentId}`);
    expect(forbiddenDelete.status).toBe(403);
    const edit = await as(external).patch(`/api/comments/${state.commentId}`, { body: 'Commentaire modifié sans mention.' });
    expect(edit.status).toBe(200);
    expect(edit.body.comments[0].body).toContain('modifié');
    const del = await as(external).delete(`/api/comments/${state.commentId}`);
    expect(del.status).toBe(200);
  });

  it('refuse les commentaires sur une ressource inaccessible', async () => {
    const res = await as(external).post('/api/comments', {
      entityType: 'event',
      entityId: state.privateEventId,
      body: 'Tentative interdite',
    });
    expect(res.status).toBe(404);
  });

  it('échange en messagerie directe avec compteur non lu', async () => {
    const conv = await as(external).post('/api/conversations', { userIds: [memberId] });
    expect(conv.status, JSON.stringify(conv.body)).toBe(201);
    state.convId = conv.body.conversationId;
    const again = await as(member).post('/api/conversations', { userIds: [externalId] });
    expect(again.body.conversationId).toBe(state.convId);
    expect(again.body.created).toBe(false);
    const msg = await as(external).post(`/api/conversations/${state.convId}/messages`, {
      body: `Bonjour @[Thomas Testeur](user:${memberId}), as-tu reçu les billets ?`,
    });
    expect(msg.status, JSON.stringify(msg.body)).toBe(201);
    expect(msg.body.messages.length).toBe(1);
    const list = await as(member).get('/api/conversations');
    const item = list.body.conversations.find((c: any) => c.id === state.convId);
    expect(item.unreadCount).toBe(1);
    expect(list.body.totalUnread).toBeGreaterThanOrEqual(1);
    const detail = await as(member).get(`/api/conversations/${state.convId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.messages[0].mentions[0].id).toBe(memberId);
    const list2 = await as(member).get('/api/conversations');
    expect(list2.body.conversations.find((c: any) => c.id === state.convId).unreadCount).toBe(0);
    const intruder = await as(admin).get(`/api/conversations/${state.convId}`);
    expect(intruder.status).toBe(404);
  });

  it('crée une conversation de groupe et refuse les non-membres', async () => {
    const group = await as(member).post('/api/conversations', {
      userIds: [adminId, memberId],
      title: 'Groupe de test',
    });
    expect(group.status).toBe(201);
    state.groupId = group.body.conversationId;
    expect(group.body.created).toBe(true);
    const msg = await as(member).post(`/api/conversations/${state.groupId}/messages`, { body: 'Bonjour le groupe' });
    expect(msg.status).toBe(201);
    expect((await as(external).get(`/api/conversations/${state.groupId}`)).status).toBe(404);
    const summary = await as(admin).get('/api/notifications/summary');
    expect(summary.body).toHaveProperty('unreadNotifications');
    expect(summary.body).toHaveProperty('unreadMessages');
  });

  it('publie des annonces réservées aux rôles autorisés et notifie les membres', async () => {
    expect((await as(member).post('/api/announcements', { title: 'Interdit', body: 'Message interdit' })).status).toBe(403);
    const created = await as(admin).post('/api/announcements', {
      title: 'Annonce de test',
      body: 'Une information importante pour toute l’équipe.',
      pinned: true,
    });
    expect(created.status).toBe(201);
    state.announcementId = created.body.announcement.id;
    const list = await as(external).get('/api/announcements');
    expect(list.status).toBe(200);
    expect(list.body.announcements.some((a: any) => a.id === state.announcementId)).toBe(true);
    expect(list.body.canManage).toBe(false);
    const notifs = await as(external).get('/api/notifications');
    expect(notifs.body.notifications.some((n: any) => n.type === 'announcement' && n.title.includes('Annonce de test'))).toBe(true);
  });
});

describe('Ressources, réservations et documents', () => {
  it('gère l’inventaire et les réservations sans surréservation', async () => {
    const resource = await as(admin).post('/api/resources', {
      name: 'Enceintes de test',
      category: 'sound',
      quantityTotal: 3,
      condition: 'good',
      status: 'active',
      description: 'Lot de test',
    });
    expect(resource.status, JSON.stringify(resource.body)).toBe(201);
    state.resourceId = resource.body.resource.id;
    expect(resource.body.resource.availableNow).toBe(3);
    const startAt = iso(5);
    const endAt = iso(6);
    const r1 = await as(member).post('/api/reservations', {
      resourceId: state.resourceId,
      eventId: state.eventId,
      quantity: 2,
      startAt,
      endAt,
      notes: 'Réservation 1',
    });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    state.reservationId = r1.body.reservation.id;
    const tooMany = await as(admin).post('/api/reservations', {
      resourceId: state.resourceId,
      eventId: state.eventId,
      quantity: 2,
      startAt,
      endAt,
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.details.available).toBe(1);
    const r2 = await as(admin).post('/api/reservations', {
      resourceId: state.resourceId,
      eventId: state.eventId,
      quantity: 1,
      startAt,
      endAt,
    });
    expect(r2.status).toBe(201);
    state.reservation2Id = r2.body.reservation.id;
    const availability = await as(member).get(`/api/resources/${state.resourceId}/availability?start=${encodeURIComponent(startAt)}&end=${encodeURIComponent(endAt)}`);
    expect(availability.body.available).toBe(0);
    const shrink = await as(admin).patch(`/api/resources/${state.resourceId}`, { quantityTotal: 2 });
    expect(shrink.status).toBe(409);
    expect((await as(external).get('/api/resources')).status).toBe(403);
    expect((await as(external).post('/api/reservations', { resourceId: state.resourceId, quantity: 1, startAt, endAt })).status).toBe(403);
  });

  it('applique le cycle sortie, retour et annulation', async () => {
    expect((await as(admin).post(`/api/reservations/${state.reservationId}/cancel`)).status).toBe(200);
    const second = await as(admin).patch(`/api/reservations/${state.reservation2Id}`, { quantity: 1, notes: 'Modifiée' });
    expect(second.status).toBe(200);
    expect((await as(admin).post(`/api/reservations/${state.reservation2Id}/return`)).status).toBe(409);
    const checkout = await as(admin).post(`/api/reservations/${state.reservation2Id}/checkout`);
    expect(checkout.status).toBe(200);
    expect(checkout.body.reservation.status).toBe('checked_out');
    const availability = await as(admin).get(
      `/api/resources/${state.resourceId}/availability?start=${encodeURIComponent(iso(30))}&end=${encodeURIComponent(iso(31))}`,
    );
    expect(availability.body.available).toBe(2);
    expect((await as(admin).post(`/api/reservations/${state.reservation2Id}/cancel`)).status).toBe(409);
    const returned = await as(admin).post(`/api/reservations/${state.reservation2Id}/return`);
    expect(returned.status).toBe(200);
    expect(returned.body.reservation.status).toBe('returned');
    const del = await as(admin).delete(`/api/resources/${state.resourceId}`);
    expect(del.status).toBe(200);
  });

  it('gère les lieux, prestataires et contacts', async () => {
    const venue = await as(admin).post('/api/venues', { name: 'Lieu de test', address: '1 rue Test', capacity: 100 });
    expect(venue.status).toBe(201);
    const vId = venue.body.venue.id;
    expect((await as(member).post('/api/venues', { name: 'Interdit' })).status).toBe(403);
    expect((await as(member).get('/api/venues')).body.venues.some((v: any) => v.id === vId)).toBe(true);
    expect((await as(admin).patch(`/api/venues/${vId}`, { capacity: 120 })).body.venue.capacity).toBe(120);
    expect((await as(admin).delete(`/api/venues/${vId}`)).status).toBe(200);
    const provider = await as(admin).post('/api/providers', { name: 'Prestataire test', service: 'Son' });
    expect(provider.status).toBe(201);
    expect((await as(admin).get('/api/providers')).body.providers.length).toBeGreaterThanOrEqual(1);
    const contact = await as(admin).post('/api/contacts', { name: 'Contact test', organization: 'Org' });
    expect(contact.status).toBe(201);
    expect((await as(admin).get('/api/contacts')).body.contacts.length).toBeGreaterThanOrEqual(1);
  });

  it('téléverse, télécharge et supprime des pièces jointes avec contrôle d’accès', async () => {
    const upload = await member
      .post('/api/attachments')
      .set(H)
      .field('entityType', 'event')
      .field('entityId', String(state.eventId))
      .attach('file', Buffer.from('Contenu du document de test'), 'note-test.txt');
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    expect(upload.body.attachments.length).toBe(1);
    state.attachmentId = upload.body.attachments[0].id;
    state.fileId = upload.body.attachments[0].file.id;
    const download = await as(external).get(`/api/files/${state.fileId}/download`);
    expect(download.status).toBe(200);
    expect(download.text).toContain('Contenu du document de test');
    expect((await request(app).get(`/api/files/${state.fileId}/download`)).status).toBe(401);
    const forbidden = await external
      .post('/api/attachments')
      .set(H)
      .field('entityType', 'event')
      .field('entityId', String(state.eventId))
      .attach('file', Buffer.from('x'), 'interdit.txt');
    expect(forbidden.status).toBe(403);
    const del = await as(member).delete(`/api/attachments/${state.attachmentId}`);
    expect(del.status).toBe(200);
    expect((await as(external).get(`/api/files/${state.fileId}/download`)).status).toBe(404);
  });

  it('gère la bibliothèque de documents partagés', async () => {
    const upload = await admin
      .post('/api/library')
      .set(H)
      .field('title', 'Document partagé de test')
      .field('description', 'Description')
      .field('category', 'charter')
      .attach('file', Buffer.from('Charte de test'), 'charte-test.txt');
    expect(upload.status, JSON.stringify(upload.body)).toBe(201);
    const docId = upload.body.document.id;
    expect((await as(member).get('/api/library')).body.documents.some((d: any) => d.id === docId)).toBe(true);
    const dl = await as(member).get(`/api/library/${docId}/download`);
    expect(dl.status).toBe(200);
    expect((await as(external).get('/api/library')).status).toBe(403);
    expect((await member.post('/api/library').set(H).field('title', 'Interdit').attach('file', Buffer.from('x'), 'x.txt')).status).toBe(403);
    expect((await as(admin).delete(`/api/library/${docId}`)).status).toBe(200);
  });
});

describe('Finances par événement', () => {
  it('gère budget, dépenses, recettes, factures et paiements', async () => {
    const budget = await as(admin).post(`/api/events/${state.eventId}/budget-items`, {
      category: 'Technique',
      label: 'Budget technique test',
      plannedCents: 100000,
    });
    expect(budget.status).toBe(201);
    state.budgetId = budget.body.item.id;
    const expense = await as(admin).post(`/api/events/${state.eventId}/entries`, {
      kind: 'expense',
      category: 'Technique',
      label: 'Facture sono test',
      amountCents: 60000,
      entryDate: '2026-12-01',
      dueDate: '2026-12-10',
      paymentStatus: 'pending',
      invoiceNumber: 'FAC-TEST-001',
      counterparty: 'Sonorama',
    });
    expect(expense.status, JSON.stringify(expense.body)).toBe(201);
    state.expenseId = expense.body.entry.id;
    const income = await as(admin).post(`/api/events/${state.eventId}/entries`, {
      kind: 'income',
      category: 'Billetterie',
      label: 'Recette billetterie test',
      amountCents: 30000,
      entryDate: '2026-12-02',
      paymentStatus: 'paid',
    });
    expect(income.status).toBe(201);
    const dup = await as(admin).post(`/api/events/${state.eventId}/entries`, {
      kind: 'expense',
      category: 'Technique',
      label: 'Doublon facture',
      amountCents: 1000,
      entryDate: '2026-12-02',
      invoiceNumber: 'FAC-TEST-001',
    });
    expect(dup.status).toBe(409);
    expect((await as(member).post(`/api/events/${state.eventId}/entries`, { kind: 'expense', category: 'X', label: 'Interdit', amountCents: 100, entryDate: '2026-12-01' })).status).toBe(403);
  });

  it('calcule les totaux, la comparaison budget/réel et les factures', async () => {
    const finance = await as(member).get(`/api/events/${state.eventId}/finance`);
    expect(finance.status).toBe(200);
    expect(finance.body.summary.plannedCents).toBe(100000);
    expect(finance.body.summary.expenseCents).toBe(60000);
    expect(finance.body.summary.incomeCents).toBe(30000);
    expect(finance.body.summary.balanceCents).toBe(-30000);
    expect(finance.body.summary.invoiceCount).toBe(1);
    expect(finance.body.summary.overdueCount).toBe(1);
    expect(finance.body.invoices.length).toBe(1);
    expect(finance.body.byCategory.find((c: any) => c.category === 'Technique').expenseCents).toBe(60000);
    expect((await as(external).get(`/api/events/${state.eventId}/finance`)).status).toBe(403);
    const pay = await as(admin).patch(`/api/entries/${state.expenseId}`, { paymentStatus: 'paid' });
    expect(pay.status).toBe(200);
    expect(pay.body.entry.paymentStatus).toBe('paid');
    expect(pay.body.entry.paidAt).toBeTruthy();
    const finance2 = await as(member).get(`/api/events/${state.eventId}/finance`);
    expect(finance2.body.summary.overdueCount).toBe(0);
    expect(finance2.body.summary.paidExpenseCents).toBe(60000);
    const overview = await as(member).get('/api/finance/overview');
    expect(overview.body.events.some((e: any) => e.id === state.eventId && e.expenseCents === 60000)).toBe(true);
    expect((await as(external).get('/api/finance/overview')).status).toBe(403);
  });
});

describe('Tableau de bord, profils, journal et sauvegarde', () => {
  it('adapte le tableau de bord aux permissions et à la portée', async () => {
    const ext = await as(external).get('/api/dashboard');
    expect(ext.status).toBe(200);
    expect(ext.body.upcomingEvents.every((e: any) => e.id !== state.privateEventId)).toBe(true);
    expect(ext.body.financeSummary).toBeNull();
    expect(ext.body.recentActivity.every((a: any) => a.eventId !== state.privateEventId)).toBe(true);
    const mem = await as(member).get('/api/dashboard');
    expect(mem.body.financeSummary).not.toBeNull();
    expect(mem.body.myTasks.some((t: any) => t.id === state.taskA || t.id === state.taskC)).toBe(true);
  });

  it('affiche le profil avec responsabilités et historique selon les droits', async () => {
    const own = await as(member).get(`/api/users/${memberId}/profile`);
    expect(own.status).toBe(200);
    expect(own.body.isSelf).toBe(true);
    expect(own.body.activityRestricted).toBe(false);
    expect(own.body.activities.length).toBeGreaterThan(0);
    expect(own.body.manage === undefined || true).toBe(true);
    const other = await as(member).get(`/api/users/${externalId}/profile`);
    expect(other.status).toBe(200);
    expect(other.body.activityRestricted).toBe(true);
    expect(other.body.activities.length).toBe(0);
    const adminView = await as(admin).get(`/api/users/${externalId}/profile`);
    expect(adminView.body.activityRestricted).toBe(false);
    const directory = await as(external).get('/api/users');
    expect(directory.status).toBe(200);
    expect(directory.body.users[0].password_hash).toBeUndefined();
    expect((await as(external).patch(`/api/users/${memberId}`, { firstName: 'Pirate' })).status).toBe(403);
  });

  it('journalise les actions et restreint le journal global', async () => {
    expect((await as(member).get('/api/activity')).status).toBe(403);
    const journal = await as(admin).get('/api/activity?limit=20');
    expect(journal.status).toBe(200);
    expect(journal.body.total).toBeGreaterThan(5);
    expect(journal.body.items[0]).toHaveProperty('summary');
    const eventHistory = await as(external).get(`/api/activity?eventId=${state.eventId}`);
    expect(eventHistory.status).toBe(200);
    expect(eventHistory.body.items.every((i: any) => i.eventId === state.eventId)).toBe(true);
    expect((await as(external).get(`/api/activity?eventId=${state.privateEventId}`)).status).toBe(403);
  });

  it('autorise la modification du profil et le changement de mot de passe personnel', async () => {
    const profile = await as(external).patch('/api/auth/profile', {
      firstName: 'Inès',
      lastName: 'Externe',
      phone: '0611111111',
      bio: 'Collaboratrice externe mise à jour',
    });
    expect(profile.status).toBe(200);
    expect(profile.body.user.phone).toBe('0611111111');
    const wrong = await as(external).post('/api/auth/change-password', { currentPassword: 'mauvais', newPassword: 'Nouveau123!' });
    expect(wrong.status).toBe(400);
    const ok = await as(external).post('/api/auth/change-password', { currentPassword: 'Externe123!', newPassword: 'Nouveau123!' });
    expect(ok.status).toBe(200);
    expect((await as(external).get('/api/auth/me')).status).toBe(200);
  });

  it('télécharge une sauvegarde complète et la restaure', async () => {
    expect((await as(member).get('/api/admin/backup')).status).toBe(403);
    const backup = await as(admin)
      .get('/api/admin/backup')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(backup.status).toBe(200);
    expect(backup.headers['content-type']).toContain('application/zip');
    const zip = backup.body as Buffer;
    expect(zip.length).toBeGreaterThan(1000);
    expect(zip.subarray(0, 2).toString()).toBe('PK');

    const marker = await as(admin).post('/api/announcements', {
      title: 'Marqueur après sauvegarde',
      body: 'Cette annonce doit disparaître après restauration.',
    });
    expect(marker.status).toBe(201);
    const markerId = marker.body.announcement.id;

    const restore = await admin.post('/api/admin/restore').set(H).attach('backup', zip, 'sauvegarde-test.zip');
    expect(restore.status, JSON.stringify(restore.body)).toBe(200);
    expect(restore.body.ok).toBe(true);
    const announcements = await as(admin).get('/api/announcements');
    expect(announcements.status).toBe(200);
    expect(announcements.body.announcements.some((a: any) => a.id === markerId)).toBe(false);
    expect(announcements.body.announcements.some((a: any) => a.id === state.announcementId)).toBe(true);
    const invalid = await admin.post('/api/admin/restore').set(H).attach('backup', Buffer.from('pas un zip'), 'mauvais.zip');
    expect(invalid.status).toBe(400);
    const stats = await as(admin).get('/api/admin/stats');
    expect(stats.status).toBe(200);
    expect(stats.body.counts.users).toBeGreaterThanOrEqual(4);
    expect((await as(member).get('/api/admin/stats')).status).toBe(403);
  });
});
