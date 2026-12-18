import { Router } from 'express';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import {
  eventVisibilityScope,
  hasPerm,
  taskVisibilityScope,
} from '../access';
import { getDb } from '../db';
import { nowIso, parseJson } from '../utils';

export const dashboardRouter = Router();
dashboardRouter.use(authMiddleware);

function taskRows(whereSql: string, params: unknown[], limit: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.id, t.title, t.priority, t.due_date AS dueDate, t.event_id AS eventId, e.name AS eventName,
              ts.id AS statusId, ts.name AS statusName, ts.color AS statusColor, ts.is_done AS statusIsDone,
              (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id) AS subtaskCount,
              (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.is_done = 1) AS doneSubtaskCount
       FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id LEFT JOIN events e ON e.id = t.event_id
       WHERE ${whereSql}
       ORDER BY (t.due_date IS NULL) ASC, t.due_date ASC,
         CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC, t.id DESC
       LIMIT ?`,
    )
    .all(...params, limit) as Record<string, any>[];
  const assignees = new Map<number, { id: number; firstName: string; lastName: string }[]>();
  if (rows.length) {
    const ph = rows.map(() => '?').join(',');
    const arows = db
      .prepare(
        `SELECT ta.task_id, u.id, u.first_name, u.last_name FROM task_assignees ta JOIN users u ON u.id = ta.user_id
         WHERE ta.task_id IN (${ph}) ORDER BY u.first_name COLLATE NOCASE`,
      )
      .all(...rows.map((r) => r.id)) as { task_id: number; id: number; first_name: string; last_name: string }[];
    for (const a of arows) {
      const list = assignees.get(a.task_id) ?? [];
      list.push({ id: a.id, firstName: a.first_name, lastName: a.last_name });
      assignees.set(a.task_id, list);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    priority: r.priority,
    dueDate: r.dueDate ?? null,
    eventId: r.eventId ?? null,
    eventName: r.eventName ?? null,
    statusId: r.statusId,
    statusName: r.statusName,
    statusColor: r.statusColor,
    statusIsDone: !!r.statusIsDone,
    subtaskCount: Number(r.subtaskCount),
    doneSubtaskCount: Number(r.doneSubtaskCount),
    assignees: assignees.get(r.id) ?? [],
  }));
}

dashboardRouter.get('/', requirePerm('dashboard.view'), (req, res) => {
  const user = getRequestUser(req);
  const db = getDb();
  const now = nowIso();
  const nowMs = Date.now();
  const in7 = new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();

  const canEvents = hasPerm(user, 'events.view');
  const canTasks = hasPerm(user, 'tasks.view');
  const canFinance = hasPerm(user, 'finance.view');
  const eventScope = eventVisibilityScope(user);
  const taskScope = taskVisibilityScope(user);

  // Événements à venir
  let upcomingEvents: any[] = [];
  let eventProgress: any[] = [];
  let upcomingEventsCount = 0;
  if (canEvents) {
    const base = `SELECT e.id, e.name, e.description, e.location, e.start_at AS startAt, e.end_at AS endAt, e.status, e.archived_at AS archivedAt,
        (SELECT f.name FROM fiches f WHERE f.id = e.place_id) AS venueName,
        u.id AS managerId, u.first_name AS managerFirstName, u.last_name AS managerLastName,
        (SELECT COUNT(*) FROM tasks t WHERE t.event_id = e.id) AS taskCount,
        (SELECT COUNT(*) FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id WHERE t.event_id = e.id AND ts.is_done = 1) AS doneCount,
        (SELECT COUNT(*) FROM event_team et WHERE et.event_id = e.id) AS teamCount,
        (SELECT COUNT(*) FROM reservations r WHERE r.event_id = e.id AND r.status IN ('reserved', 'checked_out')) AS reservationCount
       FROM events e LEFT JOIN users u ON u.id = e.manager_id
       WHERE ${eventScope.sql} AND e.archived_at IS NULL AND e.end_at >= ? AND e.status <> 'cancelled'`;
    const rows = db
      .prepare(`${base} ORDER BY e.start_at ASC LIMIT 6`)
      .all(...eventScope.params, now) as Record<string, any>[];
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events e WHERE ${eventScope.sql} AND e.archived_at IS NULL AND e.end_at >= ? AND e.status <> 'cancelled'`,
      )
      .get(...eventScope.params, now) as { c: number };
    upcomingEventsCount = countRow.c;
    const mapEvent = (r: Record<string, any>) => {
      const taskCount = Number(r.taskCount);
      const doneCount = Number(r.doneCount);
      return {
        id: r.id,
        name: r.name,
        description: r.description,
        location: r.location,
        venueName: r.venueName ?? null,
        startAt: r.startAt,
        endAt: r.endAt,
        status: r.status,
        manager: r.managerId ? { id: r.managerId, firstName: r.managerFirstName, lastName: r.managerLastName } : null,
        taskCount,
        doneCount,
        progress: taskCount ? Math.round((doneCount / taskCount) * 100) : 0,
        teamCount: Number(r.teamCount),
        reservationCount: Number(r.reservationCount),
      };
    };
    upcomingEvents = rows.map(mapEvent);
    const next = upcomingEvents[0];
    if (next) {
      next.lineup = (db
        .prepare(
          `SELECT f.id, f.name, ef.status, ef.set_start AS setStart, ef.set_end AS setEnd FROM event_fiches ef JOIN fiches f ON f.id = ef.fiche_id
           WHERE ef.event_id = ? AND ef.role = 'artiste' AND ef.status <> 'refuse'
           ORDER BY (ef.set_start IS NULL), ef.set_start, f.name COLLATE NOCASE`,
        )
        .all(next.id) as Record<string, any>[]).map((a) => ({ id: a.id, name: a.name, status: a.status, setStart: a.setStart ?? null, setEnd: a.setEnd ?? null }));
    }
    eventProgress = upcomingEvents.slice(0, 5);
  }

  // Tâches
  let myTaskCount = 0;
  let myTasks: any[] = [];
  let overdueTasks: any[] = [];
  let overdueCount = 0;
  let upcomingDeadlines: any[] = [];
  let openTasksCount = 0;
  if (canTasks) {
    const notDone = 'ts.is_done = 0';
    myTaskCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
           WHERE ${taskScope.sql} AND ${notDone} AND EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?)`,
        )
        .get(...taskScope.params, user.id) as { c: number }
    ).c;
    myTasks = taskRows(
      `${taskScope.sql} AND ${notDone} AND EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?)`,
      [...taskScope.params, user.id],
      6,
    );
    openTasksCount = (
      db
        .prepare(`SELECT COUNT(*) AS c FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id WHERE ${taskScope.sql} AND ${notDone}`)
        .get(...taskScope.params) as { c: number }
    ).c;
    overdueCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id
           WHERE ${taskScope.sql} AND ${notDone} AND t.due_date IS NOT NULL AND t.due_date < ?`,
        )
        .get(...taskScope.params, now) as { c: number }
    ).c;
    overdueTasks = taskRows(`${taskScope.sql} AND ${notDone} AND t.due_date IS NOT NULL AND t.due_date < ?`, [...taskScope.params, now], 6);
    upcomingDeadlines = taskRows(
      `${taskScope.sql} AND ${notDone} AND t.due_date IS NOT NULL AND t.due_date >= ? AND t.due_date <= ?`,
      [...taskScope.params, now, in7],
      6,
    );
  }

  // Activités récentes (portée selon permissions)
  const logWhere: string[] = [];
  const logParams: unknown[] = [];
  if (!hasPerm(user, 'audit.view')) {
    const ors: string[] = ['a.actor_id = ?'];
    const params: unknown[] = [user.id];
    if (canEvents) {
      ors.push(`a.event_id IN (SELECT e.id FROM events e WHERE ${eventScope.sql})`);
      params.push(...eventScope.params);
    }
    if (canTasks) {
      ors.push(`a.task_id IN (SELECT t.id FROM tasks t WHERE ${taskScope.sql})`);
      params.push(...taskScope.params);
    }
    if (hasPerm(user, 'announcements.view')) ors.push("a.entity_type = 'announcement'");
    logWhere.push(`(${ors.join(' OR ')})`);
    logParams.push(...params);
  }
  const recentActivity = db
    .prepare(
      `SELECT a.id, a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.event_id AS eventId, a.task_id AS taskId,
              a.summary, a.metadata, a.created_at AS createdAt,
              u.id AS actorId, u.first_name AS actorFirstName, u.last_name AS actorLastName,
              e.name AS eventName, t.title AS taskTitle
       FROM activity_logs a LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN events e ON e.id = a.event_id LEFT JOIN tasks t ON t.id = a.task_id
       ${logWhere.length ? `WHERE ${logWhere.join(' AND ')}` : ''}
       ORDER BY a.created_at DESC, a.id DESC LIMIT 10`,
    )
    .all(...logParams) as Record<string, any>[];

  // Annonces
  const announcements = hasPerm(user, 'announcements.view')
    ? (db
        .prepare(
          `SELECT a.id, a.title, a.body, a.pinned, a.created_at AS createdAt,
                  u.id AS authorId, u.first_name AS authorFirstName, u.last_name AS authorLastName
           FROM announcements a LEFT JOIN users u ON u.id = a.author_id
           ORDER BY a.pinned DESC, a.created_at DESC LIMIT 3`,
        )
        .all() as Record<string, any>[])
    : [];

  // Notifications
  const notifications = (db
    .prepare(
      `SELECT id, type, title, body, link, is_read AS isRead, created_at AS createdAt
       FROM notifications WHERE user_id = ? ORDER BY is_read ASC, created_at DESC, id DESC LIMIT 5`,
    )
    .all(user.id) as Record<string, any>[]).map((n) => ({ ...n, isRead: !!n.isRead }));

  // Finances (indicateur synthétique si permission)
  let financeSummary: { plannedCents: number; expenseCents: number; incomeCents: number; eventsCount: number } | null = null;
  if (canFinance) {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM((SELECT COALESCE(SUM(b.planned_cents), 0) FROM budget_items b WHERE b.event_id = e.id)), 0) AS planned,
                COALESCE(SUM((SELECT COALESCE(SUM(f.amount_cents), 0) FROM finance_entries f WHERE f.event_id = e.id AND f.kind = 'expense')), 0) AS expense,
                COALESCE(SUM((SELECT COALESCE(SUM(f.amount_cents), 0) FROM finance_entries f WHERE f.event_id = e.id AND f.kind = 'income')), 0) AS income,
                COUNT(*) AS events
         FROM events e WHERE ${eventScope.sql} AND e.archived_at IS NULL`,
      )
      .get(...eventScope.params) as Record<string, any>;
    financeSummary = {
      plannedCents: Number(row.planned),
      expenseCents: Number(row.expense),
      incomeCents: Number(row.income),
      eventsCount: Number(row.events),
    };
  }

  // L'équipe : qui porte quoi, et combien de tâches ouvertes chacun a.
  const team = (db
    .prepare(
      `SELECT u.id, u.first_name AS firstName, u.last_name AS lastName, u.title,
              (SELECT COUNT(*) FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id JOIN task_statuses ts ON ts.id = t.status_id
               WHERE ta.user_id = u.id AND ts.is_done = 0) AS openTasks
       FROM users u WHERE u.status = 'active' ORDER BY u.first_name COLLATE NOCASE, u.last_name COLLATE NOCASE`,
    )
    .all() as Record<string, any>[]).map((m) => ({ id: m.id, firstName: m.firstName, lastName: m.lastName, title: m.title ?? '', openTasks: Number(m.openTasks) }));

  res.json({
    team,
    cards: {
      myTasks: myTaskCount,
      openTasks: openTasksCount,
      overdueTasks: overdueCount,
      upcomingEvents: upcomingEventsCount,
    },
    upcomingEvents,
    eventProgress,
    myTasks,
    overdueTasks,
    upcomingDeadlines,
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      eventId: a.eventId,
      taskId: a.taskId,
      summary: a.summary,
      metadata: parseJson(a.metadata, null),
      createdAt: a.createdAt,
      actor: a.actorId ? { id: a.actorId, firstName: a.actorFirstName, lastName: a.actorLastName } : null,
      eventName: a.eventName ?? null,
      taskTitle: a.taskTitle ?? null,
    })),
    announcements: announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      pinned: !!a.pinned,
      createdAt: a.createdAt,
      author: a.authorId ? { id: a.authorId, firstName: a.authorFirstName, lastName: a.authorLastName } : null,
    })),
    notifications,
    financeSummary,
  });
});
