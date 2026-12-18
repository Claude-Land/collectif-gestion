import type { AuthUser } from './auth';
import { getDb } from './db';

export function hasPerm(user: AuthUser, permission: string): boolean {
  return user.permissions.includes(permission);
}

export type SqlScope = { sql: string; params: unknown[] };

/** Condition SQL (alias `e` pour events) limitant les événements visibles. */
export function eventVisibilityScope(user: AuthUser): SqlScope {
  if (hasPerm(user, 'events.view_all')) return { sql: '1 = 1', params: [] };
  return {
    sql: `(e.manager_id = ? OR EXISTS (SELECT 1 FROM event_team et WHERE et.event_id = e.id AND et.user_id = ?)
           OR EXISTS (SELECT 1 FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE t.event_id = e.id AND ta.user_id = ?))`,
    params: [user.id, user.id, user.id],
  };
}

/** Condition SQL (alias `t` pour tasks) limitant les tâches visibles. */
export function taskVisibilityScope(user: AuthUser): SqlScope {
  if (hasPerm(user, 'tasks.view_all')) return { sql: '1 = 1', params: [] };
  return {
    sql: `EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.user_id = ?)`,
    params: [user.id],
  };
}

export function getEventRow(eventId: number) {
  return getDb().prepare('SELECT * FROM events WHERE id = ?').get(eventId) as Record<string, any> | undefined;
}

export function getTaskRow(taskId: number) {
  return getDb().prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, any> | undefined;
}

export function isEventTeamMember(eventId: number, userId: number): boolean {
  return !!getDb()
    .prepare('SELECT 1 FROM event_team WHERE event_id = ? AND user_id = ?')
    .get(eventId, userId);
}

export function hasTaskInEvent(eventId: number, userId: number): boolean {
  return !!getDb()
    .prepare(
      `SELECT 1 FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id WHERE t.event_id = ? AND ta.user_id = ? LIMIT 1`,
    )
    .get(eventId, userId);
}

export function canViewEvent(user: AuthUser, eventId: number): boolean {
  if (!hasPerm(user, 'events.view')) return false;
  const event = getEventRow(eventId);
  if (!event) return false;
  if (hasPerm(user, 'events.view_all')) return true;
  if (event.manager_id === user.id) return true;
  if (isEventTeamMember(eventId, user.id)) return true;
  return hasTaskInEvent(eventId, user.id);
}

export function canEditEvent(user: AuthUser, eventId: number): boolean {
  if (!hasPerm(user, 'events.edit')) return false;
  const event = getEventRow(eventId);
  if (!event) return false;
  if (hasPerm(user, 'events.view_all')) return true;
  return event.manager_id === user.id || isEventTeamMember(eventId, user.id);
}

export function isTaskAssignee(taskId: number, userId: number): boolean {
  return !!getDb().prepare('SELECT 1 FROM task_assignees WHERE task_id = ? AND user_id = ?').get(taskId, userId);
}

export function canViewTask(user: AuthUser, taskId: number): boolean {
  if (!hasPerm(user, 'tasks.view')) return false;
  const task = getTaskRow(taskId);
  if (!task) return false;
  if (hasPerm(user, 'tasks.view_all')) return true;
  return isTaskAssignee(taskId, user.id);
}

export function canEditTask(user: AuthUser, taskId: number): boolean {
  if (!hasPerm(user, 'tasks.edit')) return false;
  const task = getTaskRow(taskId);
  if (!task) return false;
  if (hasPerm(user, 'tasks.view_all')) return true;
  return isTaskAssignee(taskId, user.id);
}

/** Les champs structurels (assignés, dépendances, événement) exigent une portée complète. */
export function canManageTaskStructure(user: AuthUser): boolean {
  return hasPerm(user, 'tasks.view_all');
}

export function canViewFinanceForEvent(user: AuthUser, eventId: number): boolean {
  return hasPerm(user, 'finance.view') && canViewEvent(user, eventId);
}

export function getFinanceEntryRow(entryId: number) {
  return getDb().prepare('SELECT * FROM finance_entries WHERE id = ?').get(entryId) as Record<string, any> | undefined;
}
