import { Router } from 'express';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import { getDb } from '../db';
import {
  asyncHandler,
  excerpt,
  logActivity,
  notFound,
  notify,
  nowIso,
  parseId,
  validate,
} from '../utils';
import { announcementSchema } from '../../shared/schemas';

export const notificationsRouter = Router();
notificationsRouter.use(authMiddleware);

notificationsRouter.get('/', (req, res) => {
  const user = getRequestUser(req);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, type, title, body, link, is_read AS isRead, created_at AS createdAt
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`,
    )
    .all(user.id) as Record<string, any>[];
  res.json({
    notifications: rows.map((r) => ({ ...r, isRead: !!r.isRead })),
    unreadCount: rows.filter((r) => !r.isRead).length,
  });
});

notificationsRouter.get('/summary', (req, res) => {
  const user = getRequestUser(req);
  const db = getDb();
  const unreadNotifications = (
    db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(user.id) as { c: number }
  ).c;
  const unreadMessages = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         WHERE (m.sender_id IS NULL OR m.sender_id <> ?) AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)`,
      )
      .get(user.id, user.id) as { c: number }
  ).c;
  res.json({ unreadNotifications, unreadMessages });
});

notificationsRouter.post('/:id/read', (req, res) => {
  const user = getRequestUser(req);
  const id = parseId(req.params.id);
  const db = getDb();
  const existing = db.prepare('SELECT id FROM notifications WHERE id = ? AND user_id = ?').get(id, user.id);
  if (!existing) throw notFound('Notification introuvable.');
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, user.id);
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', (req, res) => {
  const user = getRequestUser(req);
  getDb().prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(user.id);
  res.json({ ok: true });
});

// ------------------------------ Annonces ------------------------------

export const announcementsRouter = Router();
announcementsRouter.use(authMiddleware);

function serializeAnnouncement(row: Record<string, any>) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    pinned: !!row.pinned,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: row.author_id
      ? { id: row.author_id, firstName: row.author_first_name, lastName: row.author_last_name }
      : null,
  };
}

function getAnnouncement(id: number) {
  return getDb()
    .prepare(
      `SELECT a.*, u.first_name AS author_first_name, u.last_name AS author_last_name
       FROM announcements a LEFT JOIN users u ON u.id = a.author_id WHERE a.id = ?`,
    )
    .get(id) as Record<string, any> | undefined;
}

announcementsRouter.get('/', requirePerm('announcements.view'), (req, res) => {
  const user = getRequestUser(req);
  const rows = getDb()
    .prepare(
      `SELECT a.*, u.first_name AS author_first_name, u.last_name AS author_last_name
       FROM announcements a LEFT JOIN users u ON u.id = a.author_id
       ORDER BY a.pinned DESC, a.created_at DESC, a.id DESC`,
    )
    .all() as Record<string, any>[];
  res.json({
    announcements: rows.map(serializeAnnouncement),
    canManage: user.permissions.includes('announcements.manage'),
  });
});

announcementsRouter.post(
  '/',
  requirePerm('announcements.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(announcementSchema, req.body);
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO announcements (title, body, author_id, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(data.title, data.body, actor.id, data.pinned ? 1 : 0, now, now);
      const id = Number(result.lastInsertRowid);
      logActivity({
        actorId: actor.id,
        action: 'announcement.published',
        entityType: 'announcement',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a publié l’annonce « ${data.title} »`,
      });
      // Seuls les membres actifs autorisés à consulter les annonces sont notifiés.
      const recipients = db
        .prepare(
          `SELECT DISTINCT u.id FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN role_permissions rp ON rp.role_id = ur.role_id
           WHERE u.status = 'active' AND u.id <> ? AND rp.permission_key = 'announcements.view'`,
        )
        .all(actor.id) as { id: number }[];
      for (const r of recipients) {
        notify({
          userId: r.id,
          type: 'announcement',
          title: `Annonce : ${data.title}`,
          body: excerpt(data.body, 180),
          link: '/annonces',
        });
      }
      return id;
    });
    const id = create();
    res.status(201).json({ announcement: serializeAnnouncement(getAnnouncement(id)!) });
  }),
);

announcementsRouter.patch(
  '/:id',
  requirePerm('announcements.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getAnnouncement(id);
    if (!existing) throw notFound('Annonce introuvable.');
    const data = validate(announcementSchema.partial(), req.body);
    const db = getDb();
    const update = db.transaction(() => {
      db.prepare('UPDATE announcements SET title = ?, body = ?, pinned = ?, updated_at = ? WHERE id = ?').run(
        data.title ?? existing.title,
        data.body ?? existing.body,
        data.pinned !== undefined ? (data.pinned ? 1 : 0) : existing.pinned,
        nowIso(),
        id,
      );
      logActivity({
        actorId: actor.id,
        action: 'announcement.updated',
        entityType: 'announcement',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié l’annonce « ${data.title ?? existing.title} »`,
      });
    });
    update();
    res.json({ announcement: serializeAnnouncement(getAnnouncement(id)!) });
  }),
);

announcementsRouter.delete(
  '/:id',
  requirePerm('announcements.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getAnnouncement(id);
    if (!existing) throw notFound('Annonce introuvable.');
    const db = getDb();
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'announcement.deleted',
        entityType: 'announcement',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé l’annonce « ${existing.title} »`,
      });
    });
    remove();
    res.json({ ok: true });
  }),
);

