import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, getRequestUser, loadAuthUser } from '../auth';
import { canViewEvent, canViewTask, getEventRow, getTaskRow, hasPerm } from '../access';
import { getDb } from '../db';
import { listComments } from '../content';
import {
  asyncHandler,
  excerpt,
  forbidden,
  getActiveUserNames,
  logActivity,
  notFound,
  notify,
  nowIso,
  parseId,
  parseMentionTokens,
  validate,
} from '../utils';
import { commentCreateSchema, commentUpdateSchema } from '../../shared/schemas';

export const commentsRouter = Router();
commentsRouter.use(authMiddleware);

export type CommentContext = {
  entityType: 'event' | 'task';
  entityId: number;
  eventId: number | null;
  taskId: number | null;
  title: string;
  link: string;
  notifyUserIds: number[];
};

export function resolveCommentContext(
  user: { id: number; permissions: string[] },
  entityType: 'event' | 'task',
  entityId: number,
  mode: 'view' | 'manage' = 'view',
): CommentContext {
  const db = getDb();
  if (entityType === 'event') {
    const event = getEventRow(entityId);
    if (!event || !canViewEvent(user as any, entityId)) throw notFound('Événement introuvable.');
    const teamIds = (db.prepare('SELECT user_id FROM event_team WHERE event_id = ?').all(entityId) as { user_id: number }[]).map(
      (r) => r.user_id,
    );
    if (event.manager_id) teamIds.push(event.manager_id);
    return {
      entityType,
      entityId,
      eventId: entityId,
      taskId: null,
      title: `l’événement « ${event.name} »`,
      link: `/evenements/${entityId}?tab=echanges`,
      notifyUserIds: [...new Set(teamIds)],
    };
  }
  const task = getTaskRow(entityId);
  if (!task || !canViewTask(user as any, entityId)) throw notFound('Tâche introuvable.');
  const assigneeIds = (db.prepare('SELECT user_id FROM task_assignees WHERE task_id = ?').all(entityId) as { user_id: number }[]).map(
    (r) => r.user_id,
  );
  return {
    entityType,
    entityId,
    eventId: task.event_id ?? null,
    taskId: entityId,
    title: `la tâche « ${task.title} »`,
    link: `/taches?task=${entityId}`,
    notifyUserIds: assigneeIds,
  };
}

/** Vérifie qu'un membre actif peut voir l'événement ou la tâche commenté (avant de le notifier d'une mention). */
function canUserSeeEntity(userId: number, entityType: 'event' | 'task', entityId: number): boolean {
  const user = loadAuthUser(userId);
  if (!user || user.status !== 'active') return false;
  return entityType === 'event' ? canViewEvent(user, entityId) : canViewTask(user, entityId);
}

const commentQuerySchema = z.object({
  entityType: z.enum(['event', 'task']),
  entityId: z.coerce.number().int().positive(),
});

commentsRouter.get('/', (req, res) => {
  const user = getRequestUser(req);
  const query = validate(commentQuerySchema, req.query);
  resolveCommentContext(user, query.entityType, query.entityId, 'view');
  res.json({ comments: listComments(query.entityType, query.entityId) });
});

commentsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(commentCreateSchema, req.body);
    const ctx = resolveCommentContext(actor, data.entityType, data.entityId, 'manage');
    const { userIds } = parseMentionTokens(data.body);
    const activeNames = getActiveUserNames(userIds);
    // Seuls les membres actifs ayant accès à l'entité peuvent être mentionnés et notifiés.
    const mentionedIds = [...activeNames.keys()].filter(
      (uid) => uid === actor.id || canUserSeeEntity(uid, data.entityType, data.entityId),
    );
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO comments (entity_type, entity_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(data.entityType, data.entityId, actor.id, data.body, now, now);
      const commentId = Number(result.lastInsertRowid);
      const insertMention = db.prepare('INSERT OR IGNORE INTO comment_mentions (comment_id, user_id) VALUES (?, ?)');
      for (const uid of mentionedIds) insertMention.run(commentId, uid);
      logActivity({
        actorId: actor.id,
        action: 'comment.created',
        entityType: data.entityType,
        entityId: data.entityId,
        eventId: ctx.eventId,
        taskId: ctx.taskId,
        summary: `${actor.firstName} ${actor.lastName} a commenté ${ctx.title}`,
      });
      const bodyPreview = excerpt(data.body);
      for (const uid of mentionedIds) {
        if (uid === actor.id) continue;
        notify({
          userId: uid,
          type: 'mention',
          title: `${actor.firstName} ${actor.lastName} vous a mentionné`,
          body: bodyPreview,
          link: ctx.link,
        });
      }
      const mentionedSet = new Set(mentionedIds);
      for (const uid of ctx.notifyUserIds) {
        if (uid === actor.id || mentionedSet.has(uid)) continue;
        notify({
          userId: uid,
          type: 'comment',
          title: data.entityType === 'task' ? 'Nouveau commentaire sur une tâche' : 'Nouveau commentaire sur un événement',
          body: `${actor.firstName} ${actor.lastName} a commenté ${ctx.title} : ${bodyPreview}`,
          link: ctx.link,
          aggregateKey: { type: 'comment', link: ctx.link },
        });
      }
    });
    create();
    res.status(201).json({ comments: listComments(data.entityType, data.entityId) });
  }),
);

commentsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!comment) throw notFound('Commentaire introuvable.');
    if (comment.author_id !== actor.id) throw forbidden('Vous ne pouvez modifier que vos propres commentaires.');
    const data = validate(commentUpdateSchema, req.body);
    const ctx = resolveCommentContext(actor, comment.entity_type, comment.entity_id, 'view');
    const previousMentions = new Set(
      (db.prepare('SELECT user_id FROM comment_mentions WHERE comment_id = ?').all(id) as { user_id: number }[]).map(
        (r) => r.user_id,
      ),
    );
    const { userIds } = parseMentionTokens(data.body);
    const activeNames = getActiveUserNames(userIds);
    const mentionedIds = [...activeNames.keys()].filter(
      (uid) => uid === actor.id || canUserSeeEntity(uid, comment.entity_type, comment.entity_id),
    );
    const edit = db.transaction(() => {
      db.prepare('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?').run(data.body, nowIso(), id);
      db.prepare('DELETE FROM comment_mentions WHERE comment_id = ?').run(id);
      const insert = db.prepare('INSERT OR IGNORE INTO comment_mentions (comment_id, user_id) VALUES (?, ?)');
      for (const uid of mentionedIds) insert.run(id, uid);
      for (const uid of mentionedIds) {
        if (uid === actor.id || previousMentions.has(uid)) continue;
        notify({
          userId: uid,
          type: 'mention',
          title: `${actor.firstName} ${actor.lastName} vous a mentionné`,
          body: excerpt(data.body),
          link: ctx.link,
        });
      }
    });
    edit();
    res.json({ comments: listComments(comment.entity_type, comment.entity_id) });
  }),
);

commentsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!comment) throw notFound('Commentaire introuvable.');
    const canModerate = hasPerm(actor, 'roles.manage');
    if (comment.author_id !== actor.id && !canModerate) {
      throw forbidden('Vous ne pouvez supprimer que vos propres commentaires.');
    }
    const ctx = resolveCommentContext(actor, comment.entity_type, comment.entity_id, 'view');
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM comments WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'comment.deleted',
        entityType: comment.entity_type,
        entityId: comment.entity_id,
        eventId: ctx.eventId,
        taskId: ctx.taskId,
        summary: `${actor.firstName} ${actor.lastName} a supprimé un commentaire sur ${ctx.title}`,
      });
    });
    remove();
    res.json({ comments: listComments(comment.entity_type, comment.entity_id) });
  }),
);
