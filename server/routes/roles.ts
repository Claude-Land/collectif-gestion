import { Router } from 'express';
import { authMiddleware, getRequestUser, requireAnyPerm, requirePerm } from '../auth';
import { getDb } from '../db';
import {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
} from '../../shared/permissions';
import { roleSchema } from '../../shared/schemas';
import {
  conflict,
  logActivity,
  notFound,
  nowIso,
  parseId,
  validate,
  asyncHandler,
} from '../utils';

export const rolesRouter = Router();
rolesRouter.use(authMiddleware);

const roleUpdateSchema = roleSchema.partial();

function serializeRole(row: Record<string, any>) {
  const db = getDb();
  const permissions = (db
    .prepare('SELECT permission_key FROM role_permissions WHERE role_id = ? ORDER BY permission_key')
    .all(row.id) as { permission_key: string }[]).map((p) => p.permission_key);
  const memberCount = (
    db.prepare('SELECT COUNT(*) AS c FROM user_roles WHERE role_id = ?').get(row.id) as { c: number }
  ).c;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    systemKey: row.system_key,
    isAdmin: row.system_key === 'admin',
    permissions,
    memberCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function activeManagerCount(): number {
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

function replacePermissions(roleId: number, permissions: string[]): void {
  const db = getDb();
  const unique = [...new Set(permissions)].filter((p) => ALL_PERMISSIONS.includes(p));
  db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
  const insert = db.prepare('INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
  for (const p of unique) insert.run(roleId, p);
}

rolesRouter.get('/permissions', requireAnyPerm('roles.view', 'roles.manage'), (_req, res) => {
  res.json({ groups: PERMISSION_GROUPS });
});

rolesRouter.get('/', requirePerm('roles.view'), (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM roles ORDER BY system_key IS NULL, id').all() as Record<string, any>[];
  res.json({ roles: rows.map(serializeRole) });
});

rolesRouter.post(
  '/',
  requirePerm('roles.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(roleSchema, req.body);
    const db = getDb();
    const existing = db.prepare('SELECT id FROM roles WHERE name = ? COLLATE NOCASE').get(data.name);
    if (existing) throw conflict('Un rôle porte déjà ce nom.');
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO roles (name, description, system_key, created_at, updated_at) VALUES (?, ?, NULL, ?, ?)')
        .run(data.name, data.description, now, now);
      const roleId = Number(result.lastInsertRowid);
      replacePermissions(roleId, data.permissions);
      logActivity({
        actorId: actor.id,
        action: 'role.created',
        entityType: 'role',
        entityId: roleId,
        summary: `${actor.firstName} ${actor.lastName} a créé le rôle « ${data.name} »`,
      });
      return roleId;
    });
    const roleId = create();
    const row = db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) as Record<string, any>;
    res.status(201).json({ role: serializeRole(row) });
  }),
);

rolesRouter.patch(
  '/:id',
  requirePerm('roles.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Rôle introuvable.');
    const data = validate(roleUpdateSchema, req.body);
    const isAdmin = existing.system_key === 'admin';

    if (isAdmin && data.permissions) {
      const requested = [...new Set(data.permissions)].sort();
      const all = [...ALL_PERMISSIONS].sort();
      if (requested.length !== all.length || requested.some((p, i) => p !== all[i])) {
        throw conflict('Le rôle Administrateur système doit conserver toutes les permissions.');
      }
    }
    if (data.name !== undefined) {
      const duplicate = db
        .prepare('SELECT id FROM roles WHERE name = ? COLLATE NOCASE AND id <> ?')
        .get(data.name, id);
      if (duplicate) throw conflict('Un autre rôle porte déjà ce nom.');
    }
    const update = db.transaction(() => {
      const fields: string[] = [];
      const params: unknown[] = [];
      if (data.name !== undefined) {
        fields.push('name = ?');
        params.push(data.name);
      }
      if (data.description !== undefined) {
        fields.push('description = ?');
        params.push(data.description);
      }
      fields.push('updated_at = ?');
      params.push(nowIso());
      db.prepare(`UPDATE roles SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);

      if (isAdmin) {
        replacePermissions(id, [...ALL_PERMISSIONS]);
      } else if (data.permissions !== undefined) {
        replacePermissions(id, data.permissions);
      }

      if (activeManagerCount() === 0) {
        throw conflict('Le collectif doit conserver au moins un administrateur actif.');
      }

      const name = data.name ?? existing.name;
      const parts: string[] = [];
      if (data.name !== undefined) parts.push('nom');
      if (data.description !== undefined) parts.push('description');
      if (data.permissions !== undefined && !isAdmin) parts.push('permissions');
      logActivity({
        actorId: actor.id,
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié le rôle « ${name} »${parts.length ? ` (${parts.join(', ')})` : ''}`,
      });
    });
    update();
    const row = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as Record<string, any>;
    res.json({ role: serializeRole(row) });
  }),
);

rolesRouter.delete(
  '/:id',
  requirePerm('roles.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!role) throw notFound('Rôle introuvable.');
    if (role.system_key === 'admin') {
      throw conflict('Le rôle Administrateur système ne peut pas être supprimé.');
    }
    const memberCount = (db.prepare('SELECT COUNT(*) AS c FROM user_roles WHERE role_id = ?').get(id) as { c: number }).c;
    let replacementId: number | null = null;
    if (memberCount > 0) {
      const raw = req.query.replacementRoleId;
      if (!raw) {
        throw conflict('Ce rôle est attribué à des membres. Choisissez un rôle de remplacement.', {
          code: 'REPLACEMENT_REQUIRED',
          memberCount,
        });
      }
      replacementId = parseId(raw, 'Rôle de remplacement');
      if (replacementId === id) throw conflict('Le rôle de remplacement doit être différent du rôle supprimé.');
      const replacement = db.prepare('SELECT id FROM roles WHERE id = ?').get(replacementId);
      if (!replacement) throw notFound('Rôle de remplacement introuvable.');
    }

    const remove = db.transaction(() => {
      if (replacementId) {
        db.prepare(
          'INSERT OR IGNORE INTO user_roles (user_id, role_id) SELECT user_id, ? FROM user_roles WHERE role_id = ?',
        ).run(replacementId, id);
        db.prepare('DELETE FROM user_roles WHERE role_id = ?').run(id);
      }
      db.prepare('DELETE FROM roles WHERE id = ?').run(id);
      if (activeManagerCount() === 0) {
        throw conflict('Le collectif doit conserver au moins un administrateur actif.');
      }
      logActivity({
        actorId: actor.id,
        action: 'role.deleted',
        entityType: 'role',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé le rôle « ${role.name} »${memberCount ? ` et réattribué ${memberCount} membre(s)` : ''}`,
      });
    });
    remove();
    res.json({ ok: true });
  }),
);
