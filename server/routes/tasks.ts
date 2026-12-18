import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import {
  canEditTask,
  canManageTaskStructure,
  canViewEvent,
  canViewTask,
  getTaskRow,
  hasPerm,
  taskVisibilityScope,
} from '../access';
import { getConfig } from '../config';
import { getDb } from '../db';
import { listAttachments, listComments, listTaskActivities } from '../content';
import {
  asyncHandler,
  badRequest,
  conflict,
  forbidden,
  fullName,
  logActivity,
  notFound,
  notify,
  nowIso,
  parseId,
  validate,
} from '../utils';
import {
  dependencySchema,
  subtaskCreateSchema,
  subtaskUpdateSchema,
  taskCreateSchema,
  taskStatusCreateSchema,
  taskStatusUpdateSchema,
  taskUpdateSchema,
} from '../../shared/schemas';

export const tasksRouter = Router();
export const taskStatusesRouter = Router();
tasksRouter.use(authMiddleware);
taskStatusesRouter.use(authMiddleware);

function taskBaseSelect() {
  return `SELECT t.*, ts.name AS status_name, ts.color AS status_color, ts.is_done AS status_is_done, ts.position AS status_position,
    e.name AS event_name, e.archived_at AS event_archived_at, p.name AS phase_name,
    cu.first_name AS created_by_first_name, cu.last_name AS created_by_last_name,
    (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id) AS subtask_count,
    (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.is_done = 1) AS done_subtask_count,
    (SELECT COUNT(*) FROM comments c WHERE c.entity_type = 'task' AND c.entity_id = t.id) AS comment_count,
    (SELECT COUNT(*) FROM attachments a WHERE a.entity_type = 'task' AND a.entity_id = t.id) AS attachment_count,
    (SELECT COUNT(*) FROM task_dependencies d WHERE d.task_id = t.id) AS dependency_count
    FROM tasks t
    JOIN task_statuses ts ON ts.id = t.status_id
    LEFT JOIN events e ON e.id = t.event_id
    LEFT JOIN event_phases p ON p.id = t.phase_id
    LEFT JOIN users cu ON cu.id = t.created_by`;
}

function getAssigneesForTasks(taskIds: number[]) {
  const map = new Map<number, { id: number; firstName: string; lastName: string; email: string }[]>();
  if (!taskIds.length) return map;
  const placeholders = taskIds.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT ta.task_id, u.id, u.first_name, u.last_name, u.email
       FROM task_assignees ta JOIN users u ON u.id = ta.user_id
       WHERE ta.task_id IN (${placeholders}) ORDER BY u.first_name COLLATE NOCASE, u.last_name COLLATE NOCASE`,
    )
    .all(...taskIds) as { task_id: number; id: number; first_name: string; last_name: string; email: string }[];
  for (const r of rows) {
    const list = map.get(r.task_id) ?? [];
    list.push({ id: r.id, firstName: r.first_name, lastName: r.last_name, email: r.email });
    map.set(r.task_id, list);
  }
  return map;
}

function serializeTask(row: Record<string, any>, assignees: { id: number; firstName: string; lastName: string; email: string }[]) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    eventId: row.event_id ?? null,
    eventName: row.event_name ?? null,
    eventArchived: !!row.event_archived_at,
    phaseId: row.phase_id ?? null,
    phaseName: row.phase_name ?? null,
    statusId: row.status_id,
    statusName: row.status_name,
    statusColor: row.status_color,
    statusIsDone: !!row.status_is_done,
    statusPosition: row.status_position,
    priority: row.priority,
    domain: row.domain,
    dueDate: row.due_date ?? null,
    startDate: row.start_date ?? null,
    completedAt: row.completed_at ?? null,
    createdBy: row.created_by
      ? { id: row.created_by, firstName: row.created_by_first_name, lastName: row.created_by_last_name }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    subtaskCount: Number(row.subtask_count ?? 0),
    doneSubtaskCount: Number(row.done_subtask_count ?? 0),
    commentCount: Number(row.comment_count ?? 0),
    attachmentCount: Number(row.attachment_count ?? 0),
    dependencyCount: Number(row.dependency_count ?? 0),
    assignees,
  };
}

export function buildTaskDetail(taskId: number, viewer: { id: number; permissions: string[] }) {
  const db = getDb();
  const row = db.prepare(`${taskBaseSelect()} WHERE t.id = ?`).get(taskId) as Record<string, any> | undefined;
  if (!row) return null;
  const assigneesMap = getAssigneesForTasks([taskId]);
  const assignees = assigneesMap.get(taskId) ?? [];
  const subtasks = db
    .prepare('SELECT id, title, is_done AS isDone, position, created_at AS createdAt FROM subtasks WHERE task_id = ? ORDER BY position, id')
    .all(taskId) as Record<string, any>[];
  const dependencyRows = db
    .prepare(
      `SELECT t.id, t.title, t.due_date AS dueDate, ts.name AS statusName, ts.color AS statusColor, ts.is_done AS isDone
       FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_task_id JOIN task_statuses ts ON ts.id = t.status_id
       WHERE d.task_id = ? ORDER BY t.due_date IS NULL, t.due_date`,
    )
    .all(taskId) as Record<string, any>[];
  const dependentRows = db
    .prepare(
      `SELECT t.id, t.title, t.due_date AS dueDate, ts.name AS statusName, ts.color AS statusColor, ts.is_done AS isDone
       FROM task_dependencies d JOIN tasks t ON t.id = d.task_id JOIN task_statuses ts ON ts.id = t.status_id
       WHERE d.depends_on_task_id = ? ORDER BY t.due_date IS NULL, t.due_date`,
    )
    .all(taskId) as Record<string, any>[];
  const canEdit = canEditTask(viewer as any, taskId);
  const fullEdit = canEdit && canManageTaskStructure(viewer as any);
  return {
    task: serializeTask(row, assignees),
    assignees,
    subtasks: subtasks.map((s) => ({ ...s, isDone: !!s.isDone })),
    dependencies: dependencyRows.map((d) => ({ ...d, isDone: !!d.isDone })),
    dependents: dependentRows.map((d) => ({ ...d, isDone: !!d.isDone })),
    comments: listComments('task', taskId),
    attachments: listAttachments('task', taskId),
    history: listTaskActivities(taskId),
    permissions: {
      canEdit,
      canDelete: hasPerm(viewer as any, 'tasks.delete'),
      canManageStructure: fullEdit,
      canComment: hasPerm(viewer as any, 'tasks.view'),
    },
  };
}

function getStatus(id: number) {
  return getDb().prepare('SELECT * FROM task_statuses WHERE id = ?').get(id) as
    | { id: number; name: string; color: string; is_done: number; position: number }
    | undefined;
}

function getDefaultStatus() {
  const db = getDb();
  return (
    (db.prepare('SELECT * FROM task_statuses WHERE is_default = 1 LIMIT 1').get() as any) ??
    (db.prepare('SELECT * FROM task_statuses ORDER BY position, id LIMIT 1').get() as any)
  );
}

function validateAssignees(assigneeIds: number[]): number[] {
  const unique = [...new Set(assigneeIds)];
  if (!unique.length) return [];
  const placeholders = unique.map(() => '?').join(',');
  const found = getDb()
    .prepare(`SELECT id FROM users WHERE status = 'active' AND id IN (${placeholders})`)
    .all(...unique) as { id: number }[];
  if (found.length !== unique.length) throw badRequest('Un des membres assignés est introuvable ou désactivé.');
  return unique;
}

function validateDependencies(taskId: number | null, dependsOnIds: number[], viewer: { id: number; permissions: string[] }): number[] {
  const unique = [...new Set(dependsOnIds)];
  if (taskId != null && unique.includes(taskId)) throw badRequest('Une tâche ne peut pas dépendre d’elle-même.');
  const db = getDb();
  for (const depId of unique) {
    const dep = getTaskRow(depId);
    if (!dep) throw badRequest('Une des tâches prérequises est introuvable.');
    if (!canViewTask(viewer as any, depId)) throw forbidden('Vous ne pouvez pas lier une tâche que vous ne pouvez pas consulter.');
    if (taskId != null && wouldCreateCycle(depId, taskId)) {
      const title = (db.prepare('SELECT title FROM tasks WHERE id = ?').get(depId) as { title: string }).title;
      throw conflict(`Dépendance circulaire : « ${title} » dépend déjà (directement ou non) de cette tâche.`);
    }
  }
  return unique;
}

/** Vrai si `startId` dépend transitivement de `targetId` (ou l'atteint). */
function wouldCreateCycle(startId: number, targetId: number): boolean {
  const db = getDb();
  const stmt = db.prepare('SELECT depends_on_task_id AS id FROM task_dependencies WHERE task_id = ?');
  const stack = [startId];
  const visited = new Set<number>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current === targetId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const row of stmt.all(current) as { id: number }[]) {
      if (!visited.has(row.id)) stack.push(row.id);
    }
  }
  return false;
}

function incompleteDependencies(dependsOnIds: number[]): { id: number; title: string }[] {
  if (!dependsOnIds.length) return [];
  const db = getDb();
  const placeholders = dependsOnIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT t.id, t.title FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
       WHERE t.id IN (${placeholders}) AND ts.is_done = 0 ORDER BY t.title`,
    )
    .all(...dependsOnIds) as { id: number; title: string }[];
}

function assertPhaseMatchesEvent(phaseId: number | null | undefined, eventId: number | null): void {
  if (phaseId == null) return;
  const phase = getDb().prepare('SELECT event_id FROM event_phases WHERE id = ?').get(phaseId) as { event_id: number } | undefined;
  if (!phase) throw badRequest('Phase introuvable.');
  if (!eventId || phase.event_id !== eventId) throw badRequest('La phase sélectionnée n’appartient pas à l’événement choisi.');
}

function getTaskDependencyIds(taskId: number): number[] {
  return (getDb().prepare('SELECT depends_on_task_id AS id FROM task_dependencies WHERE task_id = ?').all(taskId) as { id: number }[]).map(
    (r) => r.id,
  );
}

function notifyAssignees(
  userIds: number[],
  input: { type: string; title: string; body: string; link: string; actorId: number },
): void {
  for (const userId of new Set(userIds)) {
    if (userId === input.actorId) continue;
    notify({
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      link: input.link,
      aggregateKey: { type: input.type, link: input.link },
    });
  }
}

const taskListQuerySchema = z.object({
  eventId: z.coerce.number().int().positive().optional(),
  assigneeId: z.coerce.number().int().positive().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  domain: z.string().max(30).optional(),
  statusId: z.coerce.number().int().positive().optional(),
  search: z.string().max(160).optional(),
  mine: z.enum(['0', '1']).optional(),
  dueFrom: z.string().optional(),
  dueTo: z.string().optional(),
});

tasksRouter.get('/', requirePerm('tasks.view'), (req, res) => {
  const user = getRequestUser(req);
  const query = validate(taskListQuerySchema, req.query);
  const scope = taskVisibilityScope(user);
  const db = getDb();
  const where: string[] = [scope.sql];
  const params: unknown[] = [...scope.params];
  if (query.eventId) {
    where.push('t.event_id = ?');
    params.push(query.eventId);
  }
  if (query.assigneeId) {
    where.push('EXISTS (SELECT 1 FROM task_assignees ta2 WHERE ta2.task_id = t.id AND ta2.user_id = ?)');
    params.push(query.assigneeId);
  }
  if (query.mine === '1') {
    where.push('EXISTS (SELECT 1 FROM task_assignees ta3 WHERE ta3.task_id = t.id AND ta3.user_id = ?)');
    params.push(user.id);
  }
  if (query.domain) {
    where.push('t.domain = ?');
    params.push(query.domain);
  }
  if (query.priority) {
    where.push('t.priority = ?');
    params.push(query.priority);
  }
  if (query.statusId) {
    where.push('t.status_id = ?');
    params.push(query.statusId);
  }
  if (query.search) {
    where.push('(t.title LIKE ? OR t.description LIKE ?)');
    const like = `%${query.search}%`;
    params.push(like, like);
  }
  if (query.dueFrom && !Number.isNaN(Date.parse(query.dueFrom))) {
    where.push('t.due_date IS NOT NULL AND t.due_date >= ?');
    params.push(new Date(query.dueFrom).toISOString());
  }
  if (query.dueTo && !Number.isNaN(Date.parse(query.dueTo))) {
    where.push('t.due_date IS NOT NULL AND t.due_date <= ?');
    params.push(new Date(query.dueTo).toISOString());
  }
  const rows = db
    .prepare(
      `${taskBaseSelect()} WHERE ${where.join(' AND ')}
       ORDER BY ts.is_done ASC, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC,
       (t.due_date IS NULL) ASC, t.due_date ASC, t.id DESC`,
    )
    .all(...params) as Record<string, any>[];
  const assignees = getAssigneesForTasks(rows.map((r) => r.id));
  res.json({ tasks: rows.map((r) => serializeTask(r, assignees.get(r.id) ?? [])) });
});

tasksRouter.get(
  '/:id',
  requirePerm('tasks.view'),
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const id = parseId(req.params.id);
    if (!canViewTask(user, id)) throw notFound('Tâche introuvable.');
    const detail = buildTaskDetail(id, user);
    if (!detail) throw notFound('Tâche introuvable.');
    res.json(detail);
  }),
);

tasksRouter.post(
  '/',
  requirePerm('tasks.create'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(taskCreateSchema, req.body);
    const db = getDb();
    const eventId = data.eventId ?? null;
    let phaseId = data.phaseId ?? null;
    if (eventId != null) {
      if (!canViewEvent(actor, eventId)) throw badRequest('Événement introuvable ou non accessible.');
    } else if (phaseId != null) {
      throw badRequest('Choisissez un événement avant de sélectionner une phase.');
    }
    assertPhaseMatchesEvent(phaseId, eventId);
    const status = data.statusId ? getStatus(data.statusId) : getDefaultStatus();
    if (!status) throw conflict('Aucun statut de tâche n’est configuré.');
    const assigneeIds = validateAssignees(data.assigneeIds ?? []);
    const dependsOnIds = validateDependencies(null, data.dependsOnIds ?? [], actor);
    if (status.is_done) {
      const incomplete = incompleteDependencies(dependsOnIds);
      if (incomplete.length) {
        throw conflict(`Impossible de terminer cette tâche : ${incomplete.length} dépendance(s) non terminée(s).`, {
          incompleteDependencies: incomplete,
        });
      }
    }
    const dueDate = data.dueDate ? new Date(data.dueDate).toISOString() : null;
    const startDate = data.startDate ? new Date(data.startDate).toISOString() : null;

    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO tasks (title, description, event_id, phase_id, status_id, priority, due_date, start_date, created_by, created_at, updated_at, completed_at, domain)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          data.title,
          data.description,
          eventId,
          phaseId,
          status.id,
          data.priority,
          dueDate,
          startDate,
          actor.id,
          now,
          now,
          status.is_done ? now : null,
          data.domain ?? 'general',
        );
      const taskId = Number(result.lastInsertRowid);
      const insertAssignee = db.prepare('INSERT INTO task_assignees (task_id, user_id, assigned_at) VALUES (?, ?, ?)');
      for (const uid of assigneeIds) insertAssignee.run(taskId, uid, now);
      const insertDep = db.prepare('INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES (?, ?, ?)');
      for (const depId of dependsOnIds) insertDep.run(taskId, depId, now);
      logActivity({
        actorId: actor.id,
        action: 'task.created',
        entityType: 'task',
        entityId: taskId,
        eventId,
        taskId,
        summary: `${actor.firstName} ${actor.lastName} a créé la tâche « ${data.title} »${assigneeIds.length ? ` et l’a attribuée à ${assigneeIds.length} membre(s)` : ''}`,
      });
      const link = `/taches?task=${taskId}`;
      for (const uid of assigneeIds) {
        if (uid === actor.id) continue;
        notify({
          userId: uid,
          type: 'task_assigned',
          title: 'Nouvelle tâche attribuée',
          body: `${actor.firstName} ${actor.lastName} vous a attribué « ${data.title} ».`,
          link,
          aggregateKey: { type: 'task_assigned', link },
        });
      }
      return taskId;
    });
    const taskId = create();
    res.status(201).json(buildTaskDetail(taskId, actor));
  }),
);

tasksRouter.patch(
  '/:id',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getTaskRow(id);
    if (!existing) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, id)) throw forbidden();
    const data = validate(taskUpdateSchema, req.body);
    const fullEdit = canManageTaskStructure(actor);
    const restrictedKeys = ['assigneeIds', 'dependsOnIds', 'eventId', 'phaseId'] as const;
    for (const key of restrictedKeys) {
      if (data[key] !== undefined && !fullEdit) {
        throw forbidden('Votre rôle permet de mettre à jour la tâche, mais pas de modifier ses assignés, son événement ou ses dépendances.');
      }
    }
    const db = getDb();

    // Valeurs cibles
    let nextEventId = existing.event_id as number | null;
    if (data.eventId !== undefined) {
      nextEventId = data.eventId ?? null;
      if (nextEventId != null && !canViewEvent(actor, nextEventId)) {
        throw badRequest('Événement introuvable ou non accessible.');
      }
    }
    let nextPhaseId: number | null = existing.phase_id ?? null;
    if (data.eventId !== undefined && data.phaseId === undefined && data.eventId !== existing.event_id) {
      nextPhaseId = null;
    }
    if (data.phaseId !== undefined) nextPhaseId = data.phaseId ?? null;
    if (nextPhaseId == null || data.phaseId !== undefined || data.eventId !== undefined) {
      if (nextPhaseId != null) assertPhaseMatchesEvent(nextPhaseId, nextEventId);
    }

    let nextStatus = getStatus(existing.status_id)!;
    if (data.statusId !== undefined && data.statusId !== existing.status_id) {
      const found = getStatus(data.statusId);
      if (!found) throw badRequest('Statut introuvable.');
      nextStatus = found;
    }

    const assigneeIds = data.assigneeIds !== undefined ? validateAssignees(data.assigneeIds) : null;
    const currentAssigneeIds = (db.prepare('SELECT user_id FROM task_assignees WHERE task_id = ?').all(id) as { user_id: number }[]).map(
      (r) => r.user_id,
    );
    const dependencyIds = data.dependsOnIds !== undefined ? validateDependencies(id, data.dependsOnIds, actor) : getTaskDependencyIds(id);
    if (nextStatus.is_done) {
      const incomplete = incompleteDependencies(dependencyIds);
      if (incomplete.length) {
        throw conflict(
          `Impossible de terminer cette tâche : ${incomplete.length} dépendance(s) non terminée(s) (${incomplete.map((d) => `« ${d.title} »`).join(', ')}).`,
          { incompleteDependencies: incomplete },
        );
      }
    }

    const dueDate = data.dueDate !== undefined ? (data.dueDate ? new Date(data.dueDate).toISOString() : null) : existing.due_date;
    const startDate =
      data.startDate !== undefined ? (data.startDate ? new Date(data.startDate).toISOString() : null) : existing.start_date;
    if (dueDate && startDate && dueDate < startDate) {
      throw badRequest('L’échéance doit être postérieure à la date de début.');
    }

    const update = db.transaction(() => {
      const now = nowIso();
      const fields: string[] = [];
      const params: unknown[] = [];
      const set = (col: string, value: unknown) => {
        fields.push(`${col} = ?`);
        params.push(value);
      };
      const parts: string[] = [];
      const nextTitle = data.title ?? existing.title;
      if (data.title !== undefined && data.title !== existing.title) {
        set('title', data.title);
        parts.push('titre');
      }
      if (data.description !== undefined && data.description !== existing.description) {
        set('description', data.description);
        parts.push('description');
      }
      if (data.eventId !== undefined && (data.eventId ?? null) !== (existing.event_id ?? null)) {
        set('event_id', data.eventId ?? null);
        parts.push('événement');
      }
      if (nextPhaseId !== (existing.phase_id ?? null)) {
        set('phase_id', nextPhaseId);
        parts.push('phase');
      }
      if (nextStatus.id !== existing.status_id) {
        set('status_id', nextStatus.id);
        parts.push(`statut (${nextStatus.name})`);
      }
      if (data.domain !== undefined && data.domain !== existing.domain) set('domain', data.domain);
      if (data.priority !== undefined && data.priority !== existing.priority) {
        set('priority', data.priority);
        parts.push('priorité');
      }
      if (data.dueDate !== undefined && dueDate !== existing.due_date) {
        set('due_date', dueDate);
        parts.push('échéance');
      }
      if (data.startDate !== undefined && startDate !== existing.start_date) {
        set('start_date', startDate);
        parts.push('date de début');
      }
      // completed_at
      let completedAt: string | null = existing.completed_at ?? null;
      if (nextStatus.is_done && !existing.completed_at) completedAt = now;
      if (!nextStatus.is_done) completedAt = null;
      if ((completedAt ?? null) !== (existing.completed_at ?? null)) {
        set('completed_at', completedAt);
      }
      set('updated_at', now);
      db.prepare(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);

      const addedAssignees: number[] = [];
      const removedAssignees: number[] = [];
      if (assigneeIds) {
        const currentSet = new Set(currentAssigneeIds);
        const nextSet = new Set(assigneeIds);
        addedAssignees.push(...assigneeIds.filter((uid) => !currentSet.has(uid)));
        removedAssignees.push(...currentAssigneeIds.filter((uid) => !nextSet.has(uid)));
        if (addedAssignees.length || removedAssignees.length) {
          parts.push('assignation');
          const insert = db.prepare('INSERT INTO task_assignees (task_id, user_id, assigned_at) VALUES (?, ?, ?)');
          for (const uid of addedAssignees) insert.run(id, uid, now);
          const del = db.prepare('DELETE FROM task_assignees WHERE task_id = ? AND user_id = ?');
          for (const uid of removedAssignees) del.run(id, uid);
        }
      }
      if (data.dependsOnIds !== undefined) {
        const currentDeps = new Set(getTaskDependencyIds(id));
        const nextDeps = new Set(dependencyIds);
        const added = dependencyIds.filter((d) => !currentDeps.has(d));
        const removed = [...currentDeps].filter((d) => !nextDeps.has(d));
        if (added.length || removed.length) {
          parts.push('dépendances');
          db.prepare('DELETE FROM task_dependencies WHERE task_id = ?').run(id);
          const insertDep = db.prepare('INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES (?, ?, ?)');
          for (const depId of dependencyIds) insertDep.run(id, depId, now);
        }
      }

      if (!parts.length) return;

      logActivity({
        actorId: actor.id,
        action: nextStatus.id !== existing.status_id ? 'task.status_changed' : 'task.updated',
        entityType: 'task',
        entityId: id,
        eventId: nextEventId,
        taskId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié la tâche « ${nextTitle} » (${parts.join(', ')})`,
        metadata: { parts, addedAssignees, removedAssignees },
      });
      const link = `/taches?task=${id}`;
      const finalAssigneeIds = assigneeIds ?? currentAssigneeIds;
      if (addedAssignees.length) {
        notifyAssignees(addedAssignees, {
          type: 'task_assigned',
          title: 'Nouvelle tâche attribuée',
          body: `${actor.firstName} ${actor.lastName} vous a attribué « ${nextTitle} ».`,
          link,
          actorId: -1,
        });
      }
      for (const uid of removedAssignees) {
        if (uid === actor.id) continue;
        notify({
          userId: uid,
          type: 'task_unassigned',
          title: 'Tâche réattribuée',
          body: `Vous n’êtes plus assigné à « ${nextTitle} ».`,
          link,
        });
      }
      const important = parts.some((p) => p !== 'description' && p !== 'assignation');
      if (important || addedAssignees.length === 0) {
        notifyAssignees(finalAssigneeIds, {
          type: 'task_updated',
          title: 'Tâche mise à jour',
          body: `${actor.firstName} ${actor.lastName} a mis à jour « ${nextTitle} » (${parts.join(', ')}).`,
          link,
          actorId: actor.id,
        });
      }
    });
    update();
    res.json(buildTaskDetail(id, actor));
  }),
);

tasksRouter.delete(
  '/:id',
  requirePerm('tasks.delete'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getTaskRow(id);
    if (!existing) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, id)) throw forbidden();
    const db = getDb();
    const files = db
      .prepare(
        `SELECT f.id, f.stored_name FROM attachments a JOIN files f ON f.id = a.file_id WHERE a.entity_type = 'task' AND a.entity_id = ?`,
      )
      .all(id) as { id: number; stored_name: string }[];
    const remove = db.transaction(() => {
      db.prepare("DELETE FROM comments WHERE entity_type = 'task' AND entity_id = ?").run(id);
      db.prepare("DELETE FROM attachments WHERE entity_type = 'task' AND entity_id = ?").run(id);
      const delFile = db.prepare('DELETE FROM files WHERE id = ?');
      for (const f of files) delFile.run(f.id);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'task.deleted',
        entityType: 'task',
        entityId: id,
        eventId: existing.event_id ?? null,
        taskId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé la tâche « ${existing.title} »`,
      });
    });
    remove();
    const { uploadsDir } = getConfig();
    for (const f of files) {
      try {
        fs.rmSync(path.join(uploadsDir, f.stored_name), { force: true });
      } catch {
        // fichier déjà absent
      }
    }
    res.json({ ok: true });
  }),
);

// ------------------------------ Sous-tâches ------------------------------

tasksRouter.post(
  '/:id/subtasks',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const taskId = parseId(req.params.id);
    const existing = getTaskRow(taskId);
    if (!existing) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, taskId)) throw forbidden();
    const data = validate(subtaskCreateSchema, req.body);
    const db = getDb();
    const add = db.transaction(() => {
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM subtasks WHERE task_id = ?').get(taskId) as { p: number }).p;
      db.prepare('INSERT INTO subtasks (task_id, title, is_done, position, created_at) VALUES (?, ?, 0, ?, ?)').run(
        taskId,
        data.title,
        pos,
        nowIso(),
      );
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), taskId);
      logActivity({
        actorId: actor.id,
        action: 'task.subtask_added',
        entityType: 'task',
        entityId: taskId,
        eventId: existing.event_id ?? null,
        taskId,
        summary: `${actor.firstName} ${actor.lastName} a ajouté la sous-tâche « ${data.title} » à « ${existing.title} »`,
      });
    });
    add();
    res.status(201).json(buildTaskDetail(taskId, actor));
  }),
);

export const subtasksRouter = Router();
subtasksRouter.use(authMiddleware);
subtasksRouter.patch(
  '/:id',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const subtask = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!subtask) throw notFound('Sous-tâche introuvable.');
    const task = getTaskRow(subtask.task_id);
    if (!task) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, task.id)) throw forbidden();
    const data = validate(subtaskUpdateSchema, req.body);
    const nextTitle = data.title ?? subtask.title;
    const nextDone = data.isDone !== undefined ? (data.isDone ? 1 : 0) : subtask.is_done;
    const change = db.transaction(() => {
      db.prepare('UPDATE subtasks SET title = ?, is_done = ? WHERE id = ?').run(nextTitle, nextDone, id);
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), task.id);
      if (data.isDone !== undefined && nextDone !== subtask.is_done) {
        logActivity({
          actorId: actor.id,
          action: 'task.subtask_toggled',
          entityType: 'task',
          entityId: task.id,
          eventId: task.event_id ?? null,
          taskId: task.id,
          summary: `${actor.firstName} ${actor.lastName} a ${nextDone ? 'coché' : 'décoché'} la sous-tâche « ${nextTitle} » de « ${task.title} »`,
        });
      } else if (data.title !== undefined && data.title !== subtask.title) {
        logActivity({
          actorId: actor.id,
          action: 'task.subtask_updated',
          entityType: 'task',
          entityId: task.id,
          eventId: task.event_id ?? null,
          taskId: task.id,
          summary: `${actor.firstName} ${actor.lastName} a renommé une sous-tâche de « ${task.title} »`,
        });
      }
    });
    change();
    res.json(buildTaskDetail(task.id, actor));
  }),
);
subtasksRouter.delete(
  '/:id',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const subtask = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!subtask) throw notFound('Sous-tâche introuvable.');
    const task = getTaskRow(subtask.task_id);
    if (!task) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, task.id)) throw forbidden();
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM subtasks WHERE id = ?').run(id);
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), task.id);
      logActivity({
        actorId: actor.id,
        action: 'task.subtask_deleted',
        entityType: 'task',
        entityId: task.id,
        eventId: task.event_id ?? null,
        taskId: task.id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé la sous-tâche « ${subtask.title} » de « ${task.title} »`,
      });
    });
    remove();
    res.json(buildTaskDetail(task.id, actor));
  }),
);

// ------------------------------ Dépendances ------------------------------

tasksRouter.post(
  '/:id/dependencies',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const taskId = parseId(req.params.id);
    const task = getTaskRow(taskId);
    if (!task) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, taskId)) throw forbidden();
    if (!canManageTaskStructure(actor)) throw forbidden('Vous ne pouvez pas modifier les dépendances de cette tâche.');
    const data = validate(dependencySchema, req.body);
    const depId = data.dependsOnTaskId;
    const dep = getTaskRow(depId);
    if (!dep) throw badRequest('Tâche prérequise introuvable.');
    if (depId === taskId) throw badRequest('Une tâche ne peut pas dépendre d’elle-même.');
    if (!canViewTask(actor, depId)) throw forbidden('Vous ne pouvez pas lier une tâche que vous ne pouvez pas consulter.');
    const db = getDb();
    const exists = db.prepare('SELECT 1 FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ?').get(taskId, depId);
    if (exists) throw conflict('Cette dépendance existe déjà.');
    if (wouldCreateCycle(depId, taskId)) {
      throw conflict(`Dépendance circulaire : « ${dep.title} » dépend déjà (directement ou non) de cette tâche.`);
    }
    const status = getStatus(task.status_id)!;
    if (status.is_done) {
      const incomplete = incompleteDependencies([depId]);
      if (incomplete.length) {
        throw conflict('Impossible d’ajouter une dépendance non terminée à une tâche déjà terminée.');
      }
    }
    const add = db.transaction(() => {
      db.prepare('INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES (?, ?, ?)').run(
        taskId,
        depId,
        nowIso(),
      );
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), taskId);
      logActivity({
        actorId: actor.id,
        action: 'task.dependency_added',
        entityType: 'task',
        entityId: taskId,
        eventId: task.event_id ?? null,
        taskId,
        summary: `${actor.firstName} ${actor.lastName} a ajouté la dépendance « ${dep.title} » à « ${task.title} »`,
      });
    });
    add();
    res.status(201).json(buildTaskDetail(taskId, actor));
  }),
);

tasksRouter.delete(
  '/:id/dependencies/:depId',
  requirePerm('tasks.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const taskId = parseId(req.params.id);
    const depId = parseId(req.params.depId, 'Dépendance');
    const task = getTaskRow(taskId);
    if (!task) throw notFound('Tâche introuvable.');
    if (!canEditTask(actor, taskId)) throw forbidden();
    if (!canManageTaskStructure(actor)) throw forbidden('Vous ne pouvez pas modifier les dépendances de cette tâche.');
    const db = getDb();
    const dep = getTaskRow(depId);
    const existing = db.prepare('SELECT 1 FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ?').get(taskId, depId);
    if (!existing) throw notFound('Dépendance introuvable.');
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ?').run(taskId, depId);
      db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), taskId);
      logActivity({
        actorId: actor.id,
        action: 'task.dependency_removed',
        entityType: 'task',
        entityId: taskId,
        eventId: task.event_id ?? null,
        taskId,
        summary: `${actor.firstName} ${actor.lastName} a retiré la dépendance « ${dep?.title ?? 'inconnue'} » de « ${task.title} »`,
      });
    });
    remove();
    res.json(buildTaskDetail(taskId, actor));
  }),
);

// ------------------------------ Statuts personnalisables ------------------------------

function listStatuses() {
  return getDb()
    .prepare(
      `SELECT s.id, s.name, s.color, s.position, s.is_done AS isDone, s.is_default AS isDefault,
              (SELECT COUNT(*) FROM tasks t WHERE t.status_id = s.id) AS taskCount
       FROM task_statuses s ORDER BY s.position, s.id`,
    )
    .all()
    .map((s: any) => ({ ...s, isDone: !!s.isDone, isDefault: !!s.isDefault }));
}

taskStatusesRouter.get('/', (req, res) => {
  const user = getRequestUser(req);
  if (!hasPerm(user, 'tasks.view')) throw forbidden();
  res.json({ statuses: listStatuses() });
});

taskStatusesRouter.post(
  '/',
  requirePerm('tasks.manage_statuses'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(taskStatusCreateSchema, req.body);
    const db = getDb();
    const existing = db.prepare('SELECT id FROM task_statuses WHERE name = ? COLLATE NOCASE').get(data.name);
    if (existing) throw conflict('Un statut porte déjà ce nom.');
    const create = db.transaction(() => {
      const count = (db.prepare('SELECT COUNT(*) AS c FROM task_statuses').get() as { c: number }).c;
      const pos =
        data.position ?? (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM task_statuses').get() as { p: number }).p;
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO task_statuses (name, color, position, is_done, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(data.name, data.color, pos, data.isDone ? 1 : 0, count === 0 ? 1 : 0, now, now);
      const statusId = Number(result.lastInsertRowid);
      logActivity({
        actorId: actor.id,
        action: 'status.created',
        entityType: 'task_status',
        entityId: statusId,
        summary: `${actor.firstName} ${actor.lastName} a créé le statut de tâche « ${data.name} »`,
      });
      return statusId;
    });
    create();
    res.status(201).json({ statuses: listStatuses() });
  }),
);

taskStatusesRouter.post(
  '/reorder',
  requirePerm('tasks.manage_statuses'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const ids = (req.body as { ids?: unknown })?.ids;
    if (!Array.isArray(ids) || !ids.every((v) => Number.isInteger(v) && v > 0)) {
      throw badRequest('Liste de statuts invalide.');
    }
    const db = getDb();
    const existing = (db.prepare('SELECT id FROM task_statuses').all() as { id: number }[]).map((r) => r.id);
    if (ids.length !== existing.length || new Set(ids).size !== ids.length || existing.some((id) => !ids.includes(id))) {
      throw badRequest('La liste doit contenir chaque statut exactement une fois.');
    }
    const reorder = db.transaction(() => {
      const stmt = db.prepare('UPDATE task_statuses SET position = ?, updated_at = ? WHERE id = ?');
      const now = nowIso();
      ids.forEach((id: number, index: number) => stmt.run(index, now, id));
      logActivity({
        actorId: actor.id,
        action: 'status.reordered',
        entityType: 'task_status',
        summary: `${actor.firstName} ${actor.lastName} a réordonné les statuts des tâches`,
      });
    });
    reorder();
    res.json({ statuses: listStatuses() });
  }),
);

/**
 * Renvoie les tâches (parmi `taskIds`) qui dépendent encore d'une tâche non terminée.
 * `movingStatusIds` liste les statuts dont les tâches vont aussi être marquées terminées par l'opération
 * (statut courant ou statut de remplacement) : leurs dépendances mutuelles seront donc satisfaites.
 */
function blockedTasksForCompletion(taskIds: number[], movingStatusIds: number[] = []) {
  if (!taskIds.length) return [] as { taskId: number; taskTitle: string; depTitle: string }[];
  const placeholders = taskIds.map(() => '?').join(',');
  const moving = movingStatusIds.length ? `AND dep.status_id NOT IN (${movingStatusIds.map(() => '?').join(',')})` : '';
  return getDb()
    .prepare(
      `SELECT DISTINCT t.id AS taskId, t.title AS taskTitle, dep.title AS depTitle
       FROM tasks t
       JOIN task_dependencies d ON d.task_id = t.id
       JOIN tasks dep ON dep.id = d.depends_on_task_id
       JOIN task_statuses dts ON dts.id = dep.status_id
       WHERE t.id IN (${placeholders}) AND dts.is_done = 0 ${moving}
       ORDER BY t.id, dep.id`,
    )
    .all(...taskIds, ...movingStatusIds) as { taskId: number; taskTitle: string; depTitle: string }[];
}

/** Tâches déjà terminées (hors statuts déplacés) qui dépendent d'une des tâches fournies. */
function doneDependentsOfTasks(taskIds: number[], movingStatusIds: number[] = []) {
  if (!taskIds.length) return [] as { taskId: number; taskTitle: string }[];
  const placeholders = taskIds.map(() => '?').join(',');
  const moving = movingStatusIds.length ? `AND t.id NOT IN (${movingStatusIds.map(() => '?').join(',')})` : '';
  return getDb()
    .prepare(
      `SELECT DISTINCT t.id AS taskId, t.title AS taskTitle
       FROM tasks t
       JOIN task_dependencies d ON d.task_id = t.id
       JOIN task_statuses ts ON ts.id = t.status_id
       WHERE d.depends_on_task_id IN (${placeholders}) AND ts.is_done = 1 ${moving}
       ORDER BY t.id`,
    )
    .all(...taskIds, ...movingStatusIds) as { taskId: number; taskTitle: string }[];
}

function describeBlockedTasks(blocked: { taskId: number; taskTitle: string }[]): string {
  const titles = [...new Set(blocked.map((b) => b.taskTitle))];
  const preview = titles.slice(0, 3).map((t) => `« ${t} »`).join(', ');
  return `${titles.length} tâche${titles.length > 1 ? 's' : ''} (${preview}${titles.length > 3 ? '…' : ''})`;
}

taskStatusesRouter.patch(
  '/:id',
  requirePerm('tasks.manage_statuses'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM task_statuses WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Statut introuvable.');
    const data = validate(taskStatusUpdateSchema, req.body);
    if (data.name !== undefined) {
      const duplicate = db.prepare('SELECT id FROM task_statuses WHERE name = ? COLLATE NOCASE AND id <> ?').get(data.name, id);
      if (duplicate) throw conflict('Un autre statut porte déjà ce nom.');
    }
    const nextDone = data.isDone !== undefined ? (data.isDone ? 1 : 0) : existing.is_done;
    if (nextDone && !existing.is_done) {
      // Le statut devient « terminé » : toutes ses tâches seraient marquées terminées.
      // On refuse si l'une d'elles dépend encore d'une tâche non terminée hors de ce statut.
      const taskIds = (db.prepare('SELECT id FROM tasks WHERE status_id = ?').all(id) as { id: number }[]).map((r) => r.id);
      const blocked = blockedTasksForCompletion(taskIds, [id]);
      if (blocked.length) {
        const blockedTasks = [...new Map(blocked.map((b) => [b.taskId, { id: b.taskId, title: b.taskTitle }])).values()];
        throw conflict(
          `Impossible de marquer ce statut comme terminé : ${describeBlockedTasks(blocked)} dépende${blockedTasks.length > 1 ? 'nt' : ''} encore de tâches non terminées. Terminez d’abord ces dépendances ou déplacez ces tâches.`,
          { blockedTasks, incompleteDependencies: blocked },
        );
      }
    }
    const update = db.transaction(() => {
      const now = nowIso();
      const nextName = data.name ?? existing.name;
      const nextColor = data.color ?? existing.color;
      const nextPos = data.position ?? existing.position;
      db.prepare('UPDATE task_statuses SET name = ?, color = ?, position = ?, is_done = ?, updated_at = ? WHERE id = ?').run(
        nextName,
        nextColor,
        nextPos,
        nextDone,
        now,
        id,
      );
      if (nextDone !== existing.is_done) {
        if (nextDone) {
          db.prepare('UPDATE tasks SET completed_at = ?, updated_at = ? WHERE status_id = ? AND completed_at IS NULL').run(now, now, id);
        } else {
          db.prepare('UPDATE tasks SET completed_at = NULL, updated_at = ? WHERE status_id = ?').run(now, id);
        }
      }
      logActivity({
        actorId: actor.id,
        action: 'status.updated',
        entityType: 'task_status',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié le statut « ${nextName} »`,
      });
    });
    update();
    res.json({ statuses: listStatuses() });
  }),
);

taskStatusesRouter.delete(
  '/:id',
  requirePerm('tasks.manage_statuses'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM task_statuses WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Statut introuvable.');
    const all = db.prepare('SELECT * FROM task_statuses ORDER BY position, id').all() as Record<string, any>[];
    if (all.length <= 1) throw conflict('Au moins un statut est requis.');
    const taskCount = (db.prepare('SELECT COUNT(*) AS c FROM tasks WHERE status_id = ?').get(id) as { c: number }).c;
    let replacementId: number | null = null;
    if (taskCount > 0) {
      const raw = req.query.replacementId;
      if (!raw) {
        throw conflict('Ce statut est utilisé par des tâches. Choisissez un statut de remplacement.', {
          code: 'REPLACEMENT_REQUIRED',
          taskCount,
        });
      }
      replacementId = parseId(raw, 'Statut de remplacement');
      if (replacementId === id) throw conflict('Le statut de remplacement doit être différent.');
      const replacement = db.prepare('SELECT * FROM task_statuses WHERE id = ?').get(replacementId) as Record<string, any> | undefined;
      if (!replacement) throw notFound('Statut de remplacement introuvable.');
      const taskIds = (db.prepare('SELECT id FROM tasks WHERE status_id = ?').all(id) as { id: number }[]).map((r) => r.id);
      if (replacement.is_done) {
        // Les tâches du statut supprimé seraient rattachées à un statut terminé.
        const blocked = blockedTasksForCompletion(taskIds, [id, replacementId]);
        if (blocked.length) {
          const blockedTasks = [...new Map(blocked.map((b) => [b.taskId, { id: b.taskId, title: b.taskTitle }])).values()];
          throw conflict(
            `Impossible de supprimer ce statut vers un statut terminé : ${describeBlockedTasks(blocked)} dépende${blockedTasks.length > 1 ? 'nt' : ''} encore de tâches non terminées. Terminez d’abord ces dépendances ou choisissez un statut de remplacement non terminé.`,
            { blockedTasks, incompleteDependencies: blocked },
          );
        }
      } else {
        // Les tâches du statut supprimé redeviennent non terminées : des tâches déjà terminées ne peuvent pas en dépendre.
        const dependents = doneDependentsOfTasks(taskIds, [id, replacementId]);
        if (dependents.length) {
          throw conflict(
            `Impossible de rattacher ces tâches à un statut non terminé : ${describeBlockedTasks(dependents)} déjà terminée${dependents.length > 1 ? 's dépendent' : ' dépend'} de tâches de ce statut. Choisissez un statut de remplacement terminé ou modifiez d’abord ces tâches.`,
            { blockedDependents: dependents },
          );
        }
      }
    }
    const remove = db.transaction(() => {
      const now = nowIso();
      if (replacementId) {
        const replacement = db.prepare('SELECT * FROM task_statuses WHERE id = ?').get(replacementId) as Record<string, any>;
        if (replacement.is_done) {
          db.prepare('UPDATE tasks SET status_id = ?, completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE status_id = ?').run(
            replacementId,
            now,
            now,
            id,
          );
        } else {
          db.prepare('UPDATE tasks SET status_id = ?, completed_at = NULL, updated_at = ? WHERE status_id = ?').run(
            replacementId,
            now,
            id,
          );
        }
      }
      db.prepare('DELETE FROM task_statuses WHERE id = ?').run(id);
      if (existing.is_default) {
        const first = db.prepare('SELECT id FROM task_statuses ORDER BY position, id LIMIT 1').get() as { id: number };
        db.prepare('UPDATE task_statuses SET is_default = 1 WHERE id = ?').run(first.id);
      }
      logActivity({
        actorId: actor.id,
        action: 'status.deleted',
        entityType: 'task_status',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé le statut « ${existing.name} »${taskCount ? ` (${taskCount} tâche(s) réattribuée(s))` : ''}`,
      });
    });
    remove();
    res.json({ statuses: listStatuses() });
  }),
);

export const _helpers = { fullName };
