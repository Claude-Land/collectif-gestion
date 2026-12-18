import { Router } from 'express';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import { canViewEvent, canViewTask, hasPerm } from '../access';
import { getDb, isDatabaseOpen } from '../db';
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
