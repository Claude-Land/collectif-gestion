import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import { canViewEvent, canViewTask, hasPerm } from '../access';
import { getConfig } from '../config';
import { getDb, isDatabaseOpen } from '../db';
import { buildBackupZip, restoreBackupZip } from '../backup';
import {
  AppError,
  asyncHandler,
  forbidden,
  logActivity,
  notFound,
  parseId,
  parseJson,
  validate,
} from '../utils';
import { z } from 'zod';

export const adminRouter = Router();

const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
});

const activityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  entityType: z.string().max(40).optional(),
  actorId: z.coerce.number().int().positive().optional(),
  eventId: z.coerce.number().int().positive().optional(),
  taskId: z.coerce.number().int().positive().optional(),
  search: z.string().max(160).optional(),
});

adminRouter.use(authMiddleware);

adminRouter.get('/activity', (req, res) => {
  const user = getRequestUser(req);
  const query = validate(activityQuerySchema, req.query);
  const db = getDb();
  const where: string[] = [];
  const params: unknown[] = [];

  if (query.eventId) {
    if (!canViewEvent(user, query.eventId)) throw forbidden();
    where.push('a.event_id = ?');
    params.push(query.eventId);
  } else if (query.taskId) {
    if (!canViewTask(user, query.taskId)) throw forbidden();
    where.push('a.task_id = ?');
    params.push(query.taskId);
  } else if (!hasPerm(user, 'audit.view')) {
    throw forbidden();
  }
  if (query.entityType) {
    where.push('a.entity_type = ?');
    params.push(query.entityType);
  }
  if (query.actorId) {
    where.push('a.actor_id = ?');
    params.push(query.actorId);
  }
  if (query.search) {
    where.push('a.summary LIKE ?');
    params.push(`%${query.search}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = query.limit ?? 50;
  const offset = query.offset ?? 0;
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM activity_logs a ${whereSql}`).get(...params) as { c: number }).c;
  const rows = db
    .prepare(
      `SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.event_id AS eventId, a.task_id AS taskId,
              a.summary, a.metadata, a.created_at AS createdAt,
              u.id AS actorId, u.first_name AS actorFirstName, u.last_name AS actorLastName, u.email AS actorEmail,
              e.name AS eventName, t.title AS taskTitle
       FROM activity_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN events e ON e.id = a.event_id
       LEFT JOIN tasks t ON t.id = a.task_id
       ${whereSql}
       ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Record<string, any>[];
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      eventId: r.eventId,
      taskId: r.taskId,
      summary: r.summary,
      metadata: parseJson(r.metadata, null),
      createdAt: r.createdAt,
      actor: r.actorId ? { id: r.actorId, firstName: r.actorFirstName, lastName: r.actorLastName, email: r.actorEmail } : null,
      eventName: r.eventName ?? null,
      taskTitle: r.taskTitle ?? null,
    })),
    total,
    limit,
    offset,
  });
});

function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) total += fs.statSync(p).size;
    }
  };
  walk(dir);
  return total;
}

adminRouter.get('/admin/stats', requirePerm('settings.manage'), (_req, res) => {
  const config = getConfig();
  const db = getDb();
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
  const backups = fs.existsSync(config.backupsDir)
    ? fs
        .readdirSync(config.backupsDir)
        .filter((f) => f.endsWith('.zip'))
        .map((f) => ({
          name: f,
          size: fs.statSync(path.join(config.backupsDir, f)).size,
          createdAt: fs.statSync(path.join(config.backupsDir, f)).mtime.toISOString(),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10)
    : [];
  res.json({
    counts: {
      users: count('users'),
      roles: count('roles'),
      events: count('events'),
      tasks: count('tasks'),
      resources: count('resources'),
      financeEntries: count('finance_entries'),
      files: count('files'),
    },
    storage: {
      databaseBytes: fs.existsSync(config.dbPath) ? fs.statSync(config.dbPath).size : 0,
      uploadsBytes: dirSize(config.uploadsDir),
    },
    databaseOpen: isDatabaseOpen(),
    recentBackups: backups,
  });
});

adminRouter.get(
  '/admin/backup',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const zip = await buildBackupZip();
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    logActivity({
      actorId: actor.id,
      action: 'backup.created',
      entityType: 'system',
      summary: `${actor.firstName} ${actor.lastName} a téléchargé une sauvegarde des données`,
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="sauvegarde-collectif-${stamp}.zip"`);
    res.setHeader('Content-Length', String(zip.length));
    res.send(zip);
  }),
);

adminRouter.post(
  '/admin/restore',
  requirePerm('settings.manage'),
  backupUpload.single('backup'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    if (!req.file) throw new AppError(400, 'Sélectionnez un fichier de sauvegarde ZIP.');
    const result = await restoreBackupZip(req.file.buffer);
    // La base vient d'être remplacée : on journalise sans clé étrangère d'acteur si celui-ci n'existe plus.
    try {
      const db = getDb();
      const actorExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(actor.id);
      db.prepare(
        `INSERT INTO activity_logs (actor_id, action, entity_type, summary, created_at) VALUES (?, 'backup.restored', 'system', ?, ?)`,
      ).run(
        actorExists ? actor.id : null,
        `${actor.firstName} ${actor.lastName} a restauré une sauvegarde (copie de sécurité : ${result.safetyBackup})`,
        new Date().toISOString(),
      );
    } catch {
      // La journalisation ne doit pas faire échouer une restauration réussie.
    }
    res.json({ ok: true, safetyBackup: result.safetyBackup });
  }),
);

adminRouter.use((_req, _res, next) => next(notFound('Route introuvable.')));
