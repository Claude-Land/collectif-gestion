import { Router } from 'express';
import { authMiddleware, getRequestUser, hashPassword, requireAnyPerm, requirePerm } from '../auth';
import {
  canViewEvent,
  eventVisibilityScope,
  hasPerm,
  taskVisibilityScope,
} from '../access';
import { getDb } from '../db';
import {
  asyncHandler,
  badRequest,
  conflict,
  forbidden,
  logActivity,
  notFound,
  nowIso,
  parseId,
  validate,
} from '../utils';
import {
  userCreateSchema,
  userUpdateSchema,
} from '../../shared/schemas';

export const usersRouter = Router();
usersRouter.use(authMiddleware);

type RoleLite = { id: number; name: string; systemKey: string | null };

export function getRolesForUsers(userIds?: number[]): Map<number, RoleLite[]> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ur.user_id, r.id, r.name, r.system_key FROM user_roles ur JOIN roles r ON r.id = ur.role_id ORDER BY r.name`,
    )
    .all() as { user_id: number; id: number; name: string; system_key: string | null }[];
  const map = new Map<number, RoleLite[]>();
  for (const row of rows) {
    if (userIds && !userIds.includes(row.user_id)) continue;
    const list = map.get(row.user_id) ?? [];
    list.push({ id: row.id, name: row.name, systemKey: row.system_key });
    map.set(row.user_id, list);
  }
  return map;
}

function serializeUser(row: Record<string, any>, roles: RoleLite[]) {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    bio: row.bio,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
    roles,
  };
}

function getUserRow(id: number) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, any> | undefined;
}

function activeRoleManagersCount(): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(DISTINCT u.id) AS count FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN role_permissions rp ON rp.role_id = ur.role_id
         WHERE u.status = 'active' AND rp.permission_key = 'roles.manage'`,
      )
      .get() as { count: number }
  ).count;
}

function assertRolesExist(roleIds: number[]): number[] {
  const unique = [...new Set(roleIds)];
  if (!unique.length) throw badRequest('Sélectionnez au moins un rôle.');
  const placeholders = unique.map(() => '?').join(',');
  const found = getDb().prepare(`SELECT id FROM roles WHERE id IN (${placeholders})`).all(...unique) as { id: number }[];
  if (found.length !== unique.length) throw badRequest('Un des rôles sélectionnés n’existe pas.');
  return unique;
}

function assertEmailAvailable(email: string, exceptUserId?: number): void {
  const existing = getDb().prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email) as
    | { id: number }
    | undefined;
  if (existing && existing.id !== exceptUserId) {
    throw conflict('Cette adresse e-mail est déjà utilisée par un autre membre.');
  }
}

// Annuaire léger utilisé par les sélecteurs de membres des modules métier : réservé aux rôles ayant au moins une permission de consultation.
usersRouter.get(
  '/options',
  requireAnyPerm(
    'members.view',
    'members.manage',
    'events.view',
    'events.create',
    'events.edit',
    'tasks.view',
    'tasks.create',
    'tasks.edit',
    'messages.use',
    'roles.view',
    'roles.manage',
    'resources.view',
    'resources.reserve',
    'resources.manage',
    'finance.view',
    'audit.view',
    'announcements.view',
    'announcements.manage',
    'settings.manage',
  ),
  (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, first_name, last_name, email, status FROM users WHERE status = 'active' ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE`,
    )
    .all() as { id: number; first_name: string; last_name: string; email: string; status: string }[];
  const roles = getRolesForUsers();
  res.json({
    users: rows.map((r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      email: r.email,
      roles: roles.get(r.id) ?? [],
    })),
  });
  },
);

usersRouter.get('/', requirePerm('members.view'), (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const db = getDb();
  const where: string[] = [];
  const params: unknown[] = [];
  if (search) {
    where.push(`(u.first_name LIKE ? OR u.last_name LIKE ? OR u.email LIKE ? OR (u.first_name || ' ' || u.last_name) LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  if (status === 'active' || status === 'disabled') {
    where.push('u.status = ?');
    params.push(status);
  }
  const rows = db
    .prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id JOIN task_statuses ts ON ts.id = t.status_id
         WHERE ta.user_id = u.id AND ts.is_done = 0) AS open_tasks
       FROM users u ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY u.status = 'active' DESC, u.first_name COLLATE NOCASE, u.last_name COLLATE NOCASE`,
    )
    .all(...params) as Record<string, any>[];
  const roles = getRolesForUsers();
  res.json({
    users: rows.map((row) => ({
      ...serializeUser(row, roles.get(row.id) ?? []),
      openTasks: row.open_tasks,
    })),
  });
});

usersRouter.post(
  '/',
  requirePerm('members.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(userCreateSchema, req.body);
    const email = data.email.toLowerCase();
    assertEmailAvailable(email);
    const roleIds = assertRolesExist(data.roleIds);
    const passwordHash = await hashPassword(data.password);
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO users (email, password_hash, first_name, last_name, phone, bio, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(email, passwordHash, data.firstName, data.lastName, data.phone, data.bio, data.status, now, now);
      const userId = Number(result.lastInsertRowid);
      const insertRole = db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)');
      for (const roleId of roleIds) insertRole.run(userId, roleId);
      logActivity({
        actorId: actor.id,
        action: 'member.created',
        entityType: 'user',
        entityId: userId,
        summary: `${actor.firstName} ${actor.lastName} a créé le compte de ${data.firstName} ${data.lastName}`,
      });
      return userId;
    });
    const userId = create();
    const row = getUserRow(userId)!;
    res.status(201).json({ user: serializeUser(row, getRolesForUsers([userId]).get(userId) ?? []) });
  }),
);

usersRouter.patch(
  '/:id',
  requirePerm('members.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const target = getUserRow(id);
    if (!target) throw notFound('Membre introuvable.');
    const data = validate(userUpdateSchema, req.body);
    const db = getDb();

    if (data.email !== undefined) {
      data.email = data.email.toLowerCase();
      assertEmailAvailable(data.email, id);
    }
    const roleIds = data.roleIds !== undefined ? assertRolesExist(data.roleIds) : undefined;
    if (id === actor.id && data.status === 'disabled') {
      throw badRequest('Vous ne pouvez pas désactiver votre propre compte.');
    }
    const passwordChanged = typeof data.password === 'string' && data.password.length > 0;
    const passwordHash = passwordChanged ? await hashPassword(data.password!) : undefined;

    const update = db.transaction(() => {
      const fields: string[] = [];
      const params: unknown[] = [];
      const map: [string, unknown][] = [
        ['first_name', data.firstName],
        ['last_name', data.lastName],
        ['email', data.email],
        ['phone', data.phone],
        ['bio', data.bio],
        ['status', data.status],
      ];
      for (const [col, value] of map) {
        if (value !== undefined) {
          fields.push(`${col} = ?`);
          params.push(value);
        }
      }
      if (passwordHash) {
        fields.push('password_hash = ?');
        params.push(passwordHash);
      }
      fields.push('updated_at = ?');
      params.push(nowIso());
      db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);

      if (roleIds) {
        db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(id);
        const insert = db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)');
        for (const roleId of roleIds) insert.run(id, roleId);
      }

      const remainingAdmins = activeRoleManagersCount();
      if (remainingAdmins === 0) {
        throw conflict('Le collectif doit conserver au moins un administrateur actif.');
      }

      if (data.status === 'disabled') {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      } else if (passwordChanged) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(id, req.sessionId ?? 0);
      }

      const changed: string[] = [];
      if (data.firstName !== undefined || data.lastName !== undefined) changed.push('identité');
      if (data.email !== undefined) changed.push('e-mail');
      if (roleIds) changed.push('rôles');
      if (data.status !== undefined) changed.push(data.status === 'disabled' ? 'désactivation' : 'activation');
      if (passwordChanged) changed.push('mot de passe');
      const targetName = `${data.firstName ?? target.first_name} ${data.lastName ?? target.last_name}`;
      logActivity({
        actorId: actor.id,
        action: 'member.updated',
        entityType: 'user',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié le compte de ${targetName}${changed.length ? ` (${changed.join(', ')})` : ''}`,
        metadata: { changed },
      });
    });
    update();

    // Si l'utilisateur courant a modifié son propre nom ou ses rôles, le client recharge /auth/me.
    const row = getUserRow(id)!;
    res.json({ user: serializeUser(row, getRolesForUsers([id]).get(id) ?? []) });
  }),
);

usersRouter.get(
  '/:id/profile',
  asyncHandler(async (req, res) => {
    const viewer = getRequestUser(req);
    const id = parseId(req.params.id);
    const target = getUserRow(id);
    if (!target) throw notFound('Membre introuvable.');
    if (id !== viewer.id && !hasPerm(viewer, 'members.view')) {
      throw forbidden();
    }
    const db = getDb();
    const roles = getRolesForUsers([id]).get(id) ?? [];
    const base = serializeUser(target, roles);

    const canViewAllEvents = hasPerm(viewer, 'events.view_all');
    const eventScope = eventVisibilityScope(viewer);
    const eventFilter = canViewAllEvents ? '1 = 1' : eventScope.sql;
    const eventParams = canViewAllEvents ? [] : eventScope.params;

    const managedEvents = hasPerm(viewer, 'events.view')
      ? (db
          .prepare(
            `SELECT e.id, e.name, e.start_at AS startAt, e.end_at AS endAt, e.status, e.archived_at AS archivedAt
             FROM events e WHERE e.manager_id = ? AND (${eventFilter})
             ORDER BY e.start_at DESC LIMIT 12`,
          )
          .all(id, ...eventParams) as Record<string, any>[])
      : [];

    const managedCount = hasPerm(viewer, 'events.view')
      ? (db
          .prepare(`SELECT COUNT(*) AS c FROM events e WHERE e.manager_id = ? AND (${eventFilter})`)
          .get(id, ...eventParams) as { c: number }).c
      : 0;

    const teamCount = hasPerm(viewer, 'events.view')
      ? (db
          .prepare(
            `SELECT COUNT(*) AS c FROM event_team et JOIN events e ON e.id = et.event_id
             WHERE et.user_id = ? AND (${eventFilter})`,
          )
          .get(id, ...eventParams) as { c: number }).c
      : 0;

    const canViewTasks = hasPerm(viewer, 'tasks.view');
    const taskScope = taskVisibilityScope(viewer);
    const taskFilter = taskScope.sql;
    const taskParams = taskScope.params;
    const tasks = canViewTasks
      ? (db
          .prepare(
            `SELECT t.id, t.title, t.priority, t.due_date AS dueDate, t.status_id AS statusId, ts.name AS statusName, ts.is_done AS isDone,
                    ts.color AS statusColor, e.id AS eventId, e.name AS eventName
             FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
             LEFT JOIN events e ON e.id = t.event_id
             WHERE t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?) AND (${taskFilter})
             ORDER BY ts.is_done ASC, (t.due_date IS NULL) ASC, t.due_date ASC LIMIT 12`,
          )
          .all(id, ...taskParams) as Record<string, any>[])
      : [];

    const openTaskCount = canViewTasks
      ? (db
          .prepare(
            `SELECT COUNT(*) AS c FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
             WHERE t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?) AND ts.is_done = 0 AND (${taskFilter})`,
          )
          .get(id, ...taskParams) as { c: number }).c
      : 0;

    const doneTaskCount = canViewTasks
      ? (db
          .prepare(
            `SELECT COUNT(*) AS c FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
             WHERE t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?) AND ts.is_done = 1 AND (${taskFilter})`,
          )
          .get(id, ...taskParams) as { c: number }).c
      : 0;

    const canSeeHistory = viewer.id === id || hasPerm(viewer, 'audit.view');
    const activities = canSeeHistory
      ? (db
          .prepare(
            `SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.event_id AS eventId,
                    a.task_id AS taskId, a.summary, a.created_at AS createdAt
             FROM activity_logs a WHERE a.actor_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 20`,
          )
          .all(id) as Record<string, any>[])
      : [];

    res.json({
      user: base,
      stats: {
        managedEvents: managedCount,
        teamEvents: teamCount,
        openTasks: openTaskCount,
        completedTasks: doneTaskCount,
      },
      managedEvents,
      tasks,
      activities,
      activityRestricted: !canSeeHistory,
      isSelf: viewer.id === id,
    });
  }),
);

