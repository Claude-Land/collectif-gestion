import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import {
  canEditEvent,
  canViewEvent,
  eventVisibilityScope,
  getEventRow,
  hasPerm,
} from '../access';
import { getDb } from '../db';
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
  eventCreateSchema,
  eventUpdateSchema,
  phaseCreateSchema,
  phaseUpdateSchema,
  teamMemberSchema,
} from '../../shared/schemas';

export const eventsRouter = Router();
export const phasesRouter = Router();
export const eventTeamRouter = Router();

eventsRouter.use(authMiddleware);
phasesRouter.use(authMiddleware);
eventTeamRouter.use(authMiddleware);

const archiveSchema = z.object({ archived: z.boolean() });
const teamUpdateSchema = z.object({ teamRole: z.string().trim().max(80) });
const eventListQuerySchema = z.object({
  status: z.enum(['draft', 'planned', 'ongoing', 'completed', 'cancelled']).optional(),
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  search: z.string().max(160).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

function progressOf(done: number, total: number): number {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

function serializeEventRow(row: Record<string, any>) {
  const taskCount = Number(row.task_count ?? 0);
  const doneCount = Number(row.done_count ?? 0);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    location: row.location,
    venueId: row.place_id ?? null,
    venueName: row.venue_name ?? null,
    startAt: row.start_at,
    endAt: row.end_at,
    status: row.status,
    managerId: row.manager_id ?? null,
    manager: row.manager_id
      ? { id: row.manager_id, firstName: row.manager_first_name, lastName: row.manager_last_name, email: row.manager_email }
      : null,
    createdBy: row.created_by ?? null,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    taskCount,
    doneCount,
    progress: progressOf(doneCount, taskCount),
    teamCount: Number(row.team_count ?? 0),
  };
}

function eventBaseQuery(whereSql: string) {
  return `SELECT e.*,
    u.first_name AS manager_first_name, u.last_name AS manager_last_name, u.email AS manager_email,
    v.name AS venue_name,
    (SELECT COUNT(*) FROM tasks t WHERE t.event_id = e.id) AS task_count,
    (SELECT COUNT(*) FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id WHERE t.event_id = e.id AND ts.is_done = 1) AS done_count,
    (SELECT COUNT(*) FROM event_team et WHERE et.event_id = e.id) AS team_count
    FROM events e
    LEFT JOIN users u ON u.id = e.manager_id
    LEFT JOIN fiches v ON v.id = e.place_id
    ${whereSql}`;
}

export function withEventPermissions(user: { id: number; permissions: string[] }, eventId: number) {
  const detail = buildEventDetail(eventId);
  if (!detail) return null;
  return {
    ...detail,
    permissions: {
      canEdit: canEditEvent(user as any, eventId),
      canArchive: hasPerm(user as any, 'events.archive') && canEditEvent(user as any, eventId),
      canViewFinance: hasPerm(user as any, 'finance.view'),
      canManageFinance: hasPerm(user as any, 'finance.view') && hasPerm(user as any, 'finance.manage'),
      canViewResources: hasPerm(user as any, 'resources.view'),
      canReserve: hasPerm(user as any, 'resources.reserve'),
    },
  };
}

function assertActiveUser(userId: number, label: string): { id: number; first_name: string; last_name: string } {
  const user = getDb().prepare(`SELECT id, first_name, last_name FROM users WHERE id = ? AND status = 'active'`).get(userId) as
    | { id: number; first_name: string; last_name: string }
    | undefined;
  if (!user) throw badRequest(`${label} introuvable ou compte désactivé.`);
  return user;
}

function assertVenue(venueId: number | null | undefined): void {
  if (venueId == null) return;
  const venue = getDb().prepare('SELECT id FROM fiches WHERE id = ?').get(venueId);
  if (!venue) throw badRequest('Lieu sélectionné introuvable.');
}

function getTeam(eventId: number) {
  return getDb()
    .prepare(
      `SELECT u.id, u.first_name AS firstName, u.last_name AS lastName, u.email, et.team_role AS teamRole, et.added_at AS addedAt
       FROM event_team et JOIN users u ON u.id = et.user_id WHERE et.event_id = ? ORDER BY u.first_name COLLATE NOCASE, u.last_name COLLATE NOCASE`,
    )
    .all(eventId) as Record<string, any>[];
}

function getPhases(eventId: number) {
  const rows = getDb()
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.phase_id = p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t JOIN task_statuses ts ON ts.id = t.status_id WHERE t.phase_id = p.id AND ts.is_done = 1) AS done_count
       FROM event_phases p WHERE p.event_id = ? ORDER BY p.position, p.id`,
    )
    .all(eventId) as Record<string, any>[];
  return rows.map((p) => ({
    id: p.id,
    eventId: p.event_id,
    name: p.name,
    description: p.description,
    startDate: p.start_date,
    endDate: p.end_date,
    position: p.position,
    taskCount: Number(p.task_count),
    doneCount: Number(p.done_count),
    progress: progressOf(Number(p.done_count), Number(p.task_count)),
  }));
}

export function buildEventDetail(eventId: number) {
  const db = getDb();
  const row = db.prepare(eventBaseQuery('WHERE e.id = ?')).get(eventId) as Record<string, any> | undefined;
  if (!row) return null;
  const event = serializeEventRow(row);
  const commentsCount = (
    db.prepare("SELECT COUNT(*) AS c FROM comments WHERE entity_type = 'event' AND entity_id = ?").get(eventId) as { c: number }
  ).c;
  const attachmentsCount = (
    db.prepare("SELECT COUNT(*) AS c FROM attachments WHERE entity_type = 'event' AND entity_id = ?").get(eventId) as { c: number }
  ).c;
  const reservationsCount = (
    db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE event_id = ? AND status <> 'cancelled'").get(eventId) as { c: number }
  ).c;
  return {
    event,
    team: getTeam(eventId),
    phases: getPhases(eventId),
    counts: { comments: commentsCount, attachments: attachmentsCount, reservations: reservationsCount },
  };
}

eventsRouter.get('/', requirePerm('events.view'), (req, res) => {
  const user = getRequestUser(req);
  const query = validate(eventListQuerySchema, req.query);
  const db = getDb();
  const scope = eventVisibilityScope(user);
  const where: string[] = [scope.sql];
  const params: unknown[] = [...scope.params];
  if (query.status) {
    where.push('e.status = ?');
    params.push(query.status);
  }
  const archived = query.archived ?? 'exclude';
  if (archived === 'exclude') where.push('e.archived_at IS NULL');
  if (archived === 'only') where.push('e.archived_at IS NOT NULL');
  if (query.search) {
    where.push('(e.name LIKE ? OR e.location LIKE ? OR e.description LIKE ?)');
    const like = `%${query.search}%`;
    params.push(like, like, like);
  }
  if (query.from && !Number.isNaN(Date.parse(query.from))) {
    where.push('e.end_at >= ?');
    params.push(new Date(query.from).toISOString());
  }
  if (query.to && !Number.isNaN(Date.parse(query.to))) {
    where.push('e.start_at <= ?');
    params.push(new Date(query.to).toISOString());
  }
  const rows = db
    .prepare(eventBaseQuery(`WHERE ${where.join(' AND ')} ORDER BY (e.archived_at IS NOT NULL), e.start_at ASC, e.id ASC`))
    .all(...params) as Record<string, any>[];
  res.json({ events: rows.map(serializeEventRow) });
});

eventsRouter.get(
  '/:id',
  requirePerm('events.view'),
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const id = parseId(req.params.id);
    if (!canViewEvent(user, id)) throw notFound('Événement introuvable.');
    const detail = withEventPermissions(user, id);
    if (!detail) throw notFound('Événement introuvable.');
    res.json(detail);
  }),
);

eventsRouter.post(
  '/',
  requirePerm('events.create'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(eventCreateSchema, req.body);
    const db = getDb();
    const managerId = data.managerId === undefined ? actor.id : data.managerId;
    if (managerId != null) assertActiveUser(managerId, 'Responsable');
    assertVenue(data.venueId);
    const team = (data.team ?? []).filter((m) => m.userId !== managerId);
    const uniqueTeam = [...new Map(team.map((m) => [m.userId, m])).values()];
    for (const member of uniqueTeam) assertActiveUser(member.userId, 'Membre de l’équipe');

    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO events (name, description, location, place_id, start_at, end_at, status, manager_id, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          data.name,
          data.description,
          data.location,
          data.venueId ?? null,
          new Date(data.startAt).toISOString(),
          new Date(data.endAt).toISOString(),
          data.status,
          managerId,
          actor.id,
          now,
          now,
        );
      const eventId = Number(result.lastInsertRowid);
      const insertTeam = db.prepare('INSERT INTO event_team (event_id, user_id, team_role, added_at) VALUES (?, ?, ?, ?)');
      for (const member of uniqueTeam) insertTeam.run(eventId, member.userId, member.teamRole ?? '', now);
      const insertPhase = db.prepare(
        `INSERT INTO event_phases (event_id, name, description, start_date, end_date, position, created_at, updated_at) VALUES (?, ?, '', NULL, NULL, ?, ?, ?)`,
      );
      ['Préparation', 'Jour J', 'Bilan'].forEach((name, index) => insertPhase.run(eventId, name, index, now, now));
      logActivity({
        actorId: actor.id,
        action: 'event.created',
        entityType: 'event',
        entityId: eventId,
        eventId,
        summary: `${actor.firstName} ${actor.lastName} a créé l’événement « ${data.name} »`,
      });
      for (const member of uniqueTeam) {
        notify({
          userId: member.userId,
          type: 'event_team',
          title: 'Nouvel événement',
          body: `Vous avez été ajouté à l’équipe de « ${data.name} ».`,
          link: `/evenements/${eventId}`,
        });
        logActivity({
          actorId: actor.id,
          action: 'event.team_added',
          entityType: 'event',
          entityId: eventId,
          eventId,
          summary: `${actor.firstName} ${actor.lastName} a ajouté ${member.teamRole ? `${member.teamRole} — ` : ''}un membre à l’équipe de « ${data.name} »`,
        });
      }
      if (managerId && managerId !== actor.id) {
        notify({
          userId: managerId,
          type: 'event_manager',
          title: 'Responsabilité d’événement',
          body: `Vous êtes responsable principal de « ${data.name} ».`,
          link: `/evenements/${eventId}`,
        });
      }
      return eventId;
    });
    const eventId = create();
    res.status(201).json(withEventPermissions(actor, eventId));
  }),
);

eventsRouter.patch(
  '/:id',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getEventRow(id);
    if (!existing) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, id)) throw forbidden();
    const data = validate(eventUpdateSchema, req.body);
    const db = getDb();

    const nextStart = data.startAt ? new Date(data.startAt).toISOString() : existing.start_at;
    const nextEnd = data.endAt ? new Date(data.endAt).toISOString() : existing.end_at;
    if (new Date(nextEnd).getTime() < new Date(nextStart).getTime()) {
      throw badRequest('La date de fin doit être postérieure à la date de début.');
    }
    if (data.managerId !== undefined && data.managerId !== null) assertActiveUser(data.managerId, 'Responsable');
    if (data.venueId !== undefined) assertVenue(data.venueId);
    let team: { userId: number; teamRole: string }[] | undefined;
    if (data.team !== undefined) {
      const managerId = data.managerId !== undefined ? data.managerId : existing.manager_id;
      team = [...new Map(data.team.filter((m) => m.userId !== managerId).map((m) => [m.userId, m])).values()];
      for (const member of team) assertActiveUser(member.userId, 'Membre de l’équipe');
    }

    const update = db.transaction(() => {
      const fields: string[] = [];
      const params: unknown[] = [];
      const set = (col: string, value: unknown) => {
        fields.push(`${col} = ?`);
        params.push(value);
      };
      const parts: string[] = [];
      if (data.name !== undefined && data.name !== existing.name) {
        set('name', data.name);
        parts.push('nom');
      }
      if (data.description !== undefined && data.description !== existing.description) {
        set('description', data.description);
        parts.push('description');
      }
      if (data.location !== undefined && data.location !== existing.location) {
        set('location', data.location);
        parts.push('lieu');
      }
      if (data.venueId !== undefined && (data.venueId ?? null) !== existing.place_id) {
        set('place_id', data.venueId ?? null);
        parts.push('lieu associé');
      }
      if (data.startAt !== undefined && nextStart !== existing.start_at) {
        set('start_at', nextStart);
        parts.push('date de début');
      }
      if (data.endAt !== undefined && nextEnd !== existing.end_at) {
        set('end_at', nextEnd);
        parts.push('date de fin');
      }
      if (data.status !== undefined && data.status !== existing.status) {
        set('status', data.status);
        parts.push('statut');
      }
      if (data.managerId !== undefined && (data.managerId ?? null) !== existing.manager_id) {
        set('manager_id', data.managerId ?? null);
        parts.push('responsable');
      }
      set('updated_at', nowIso());
      db.prepare(`UPDATE events SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);

      if (team !== undefined) {
        const current = db.prepare('SELECT user_id, team_role FROM event_team WHERE event_id = ?').all(id) as {
          user_id: number;
          team_role: string;
        }[];
        const currentIds = new Set(current.map((c) => c.user_id));
        const nextIds = new Set(team.map((t) => t.userId));
        const removed = current.filter((c) => !nextIds.has(c.user_id));
        const added = team.filter((t) => !currentIds.has(t.userId));
        if (removed.length || added.length) parts.push('équipe');
        for (const r of removed) {
          db.prepare('DELETE FROM event_team WHERE event_id = ? AND user_id = ?').run(id, r.user_id);
          logActivity({
            actorId: actor.id,
            action: 'event.team_removed',
            entityType: 'event',
            entityId: id,
            eventId: id,
            summary: `${actor.firstName} ${actor.lastName} a retiré un membre de l’équipe de « ${data.name ?? existing.name} »`,
          });
        }
        const insert = db.prepare('INSERT INTO event_team (event_id, user_id, team_role, added_at) VALUES (?, ?, ?, ?)');
        for (const a of added) {
          insert.run(id, a.userId, a.teamRole ?? '', nowIso());
          logActivity({
            actorId: actor.id,
            action: 'event.team_added',
            entityType: 'event',
            entityId: id,
            eventId: id,
            summary: `${actor.firstName} ${actor.lastName} a ajouté ${fullName(assertActiveUser(a.userId, 'Membre'))} à l’équipe de « ${data.name ?? existing.name} »`,
          });
          notify({
            userId: a.userId,
            type: 'event_team',
            title: 'Ajout à une équipe événement',
            body: `Vous avez été ajouté à l’équipe de « ${data.name ?? existing.name} ».`,
            link: `/evenements/${id}`,
          });
        }
      }

      const newManagerId = data.managerId !== undefined ? data.managerId : existing.manager_id;
      if (newManagerId && data.managerId !== undefined && newManagerId !== existing.manager_id) {
        // Le responsable principal est retiré de l'équipe pour éviter les doublons.
        db.prepare('DELETE FROM event_team WHERE event_id = ? AND user_id = ?').run(id, newManagerId);
        notify({
          userId: newManagerId,
          type: 'event_manager',
          title: 'Responsabilité d’événement',
          body: `Vous êtes désormais responsable principal de « ${data.name ?? existing.name} ».`,
          link: `/evenements/${id}`,
        });
      }

      if (parts.length) {
        logActivity({
          actorId: actor.id,
          action: 'event.updated',
          entityType: 'event',
          entityId: id,
          eventId: id,
          summary: `${actor.firstName} ${actor.lastName} a modifié « ${data.name ?? existing.name} » (${parts.join(', ')})`,
          metadata: { parts },
        });
      }
    });
    update();
    res.json(withEventPermissions(actor, id));
  }),
);

eventsRouter.post(
  '/:id/archive',
  requirePerm('events.archive'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const event = getEventRow(id);
    if (!event) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, id)) throw forbidden();
    const data = validate(archiveSchema, req.body);
    const db = getDb();
    const archive = db.transaction(() => {
      db.prepare('UPDATE events SET archived_at = ?, updated_at = ? WHERE id = ?').run(
        data.archived ? nowIso() : null,
        nowIso(),
        id,
      );
      logActivity({
        actorId: actor.id,
        action: data.archived ? 'event.archived' : 'event.restored',
        entityType: 'event',
        entityId: id,
        eventId: id,
        summary: `${actor.firstName} ${actor.lastName} a ${data.archived ? 'archivé' : 'restauré'} l’événement « ${event.name} »`,
      });
    });
    archive();
    res.json(withEventPermissions(actor, id));
  }),
);

// ------------------------------ Phases ------------------------------

eventsRouter.post(
  '/:id/phases',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const event = getEventRow(eventId);
    if (!event) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, eventId)) throw forbidden();
    const data = validate(phaseCreateSchema, req.body);
    if (data.startDate && data.endDate && data.endDate < data.startDate) {
      throw badRequest('La date de fin de la phase doit être après sa date de début.');
    }
    const db = getDb();
    const create = db.transaction(() => {
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM event_phases WHERE event_id = ?').get(eventId) as { p: number }).p;
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO event_phases (event_id, name, description, start_date, end_date, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(eventId, data.name, data.description, data.startDate ?? null, data.endDate ?? null, pos, now, now);
      const phaseId = Number(result.lastInsertRowid);
      logActivity({
        actorId: actor.id,
        action: 'event.phase_added',
        entityType: 'event',
        entityId: eventId,
        eventId,
        summary: `${actor.firstName} ${actor.lastName} a ajouté la phase « ${data.name} » à « ${event.name} »`,
      });
      return phaseId;
    });
    const phaseId = create();
    res.status(201).json({ phases: getPhases(eventId), phaseId });
  }),
);

phasesRouter.patch(
  '/:id',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const phase = db.prepare('SELECT * FROM event_phases WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!phase) throw notFound('Phase introuvable.');
    if (!canEditEvent(actor, phase.event_id)) throw forbidden();
    const data = validate(phaseUpdateSchema, req.body);
    const nextStart = data.startDate !== undefined ? data.startDate : phase.start_date;
    const nextEnd = data.endDate !== undefined ? data.endDate : phase.end_date;
    if (nextStart && nextEnd && nextEnd < nextStart) {
      throw badRequest('La date de fin de la phase doit être après sa date de début.');
    }
    db.prepare('UPDATE event_phases SET name = ?, description = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ?').run(
      data.name ?? phase.name,
      data.description ?? phase.description,
      nextStart ?? null,
      nextEnd ?? null,
      nowIso(),
      id,
    );
    logActivity({
      actorId: actor.id,
      action: 'event.phase_updated',
      entityType: 'event',
      entityId: phase.event_id,
      eventId: phase.event_id,
      summary: `${actor.firstName} ${actor.lastName} a modifié la phase « ${data.name ?? phase.name} »`,
    });
    res.json({ phases: getPhases(phase.event_id) });
  }),
);

phasesRouter.delete(
  '/:id',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const phase = db.prepare('SELECT * FROM event_phases WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!phase) throw notFound('Phase introuvable.');
    if (!canEditEvent(actor, phase.event_id)) throw forbidden();
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM event_phases WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'event.phase_deleted',
        entityType: 'event',
        entityId: phase.event_id,
        eventId: phase.event_id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé la phase « ${phase.name} »`,
      });
    });
    remove();
    res.json({ phases: getPhases(phase.event_id) });
  }),
);

// ------------------------------ Équipe ------------------------------

eventsRouter.post(
  '/:id/team',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const event = getEventRow(eventId);
    if (!event) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, eventId)) throw forbidden();
    const data = validate(teamMemberSchema, req.body);
    if (event.manager_id === data.userId) {
      throw conflict('Le responsable principal est déjà rattaché à l’événement et ne peut pas être ajouté à l’équipe.');
    }
    const member = assertActiveUser(data.userId, 'Membre');
    const db = getDb();
    const existing = db.prepare('SELECT 1 FROM event_team WHERE event_id = ? AND user_id = ?').get(eventId, data.userId);
    if (existing) throw conflict('Ce membre fait déjà partie de l’équipe organisatrice.');
    const add = db.transaction(() => {
      db.prepare('INSERT INTO event_team (event_id, user_id, team_role, added_at) VALUES (?, ?, ?, ?)').run(
        eventId,
        data.userId,
        data.teamRole ?? '',
        nowIso(),
      );
      logActivity({
        actorId: actor.id,
        action: 'event.team_added',
        entityType: 'event',
        entityId: eventId,
        eventId,
        summary: `${actor.firstName} ${actor.lastName} a ajouté ${fullName(member)} à l’équipe de « ${event.name} »${data.teamRole ? ` (${data.teamRole})` : ''}`,
      });
      if (data.userId !== actor.id) {
        notify({
          userId: data.userId,
          type: 'event_team',
          title: 'Ajout à une équipe événement',
          body: `Vous avez été ajouté à l’équipe de « ${event.name} ».`,
          link: `/evenements/${eventId}`,
        });
      }
    });
    add();
    res.status(201).json({ team: getTeam(eventId) });
  }),
);

eventsRouter.patch(
  '/:id/team/:userId',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const userId = parseId(req.params.userId, 'Membre');
    if (!getEventRow(eventId)) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, eventId)) throw forbidden();
    const data = validate(teamUpdateSchema, req.body);
    const db = getDb();
    const existing = db.prepare('SELECT 1 FROM event_team WHERE event_id = ? AND user_id = ?').get(eventId, userId);
    if (!existing) throw notFound('Ce membre ne fait pas partie de l’équipe.');
    db.prepare('UPDATE event_team SET team_role = ? WHERE event_id = ? AND user_id = ?').run(data.teamRole, eventId, userId);
    logActivity({
      actorId: actor.id,
      action: 'event.team_updated',
      entityType: 'event',
      entityId: eventId,
      eventId,
      summary: `${actor.firstName} ${actor.lastName} a mis à jour le rôle d’un membre de l’équipe`,
    });
    res.json({ team: getTeam(eventId) });
  }),
);

eventsRouter.delete(
  '/:id/team/:userId',
  requirePerm('events.edit'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const userId = parseId(req.params.userId, 'Membre');
    const event = getEventRow(eventId);
    if (!event) throw notFound('Événement introuvable.');
    if (!canEditEvent(actor, eventId)) throw forbidden();
    const db = getDb();
    const member = db
      .prepare('SELECT u.first_name, u.last_name FROM event_team et JOIN users u ON u.id = et.user_id WHERE et.event_id = ? AND et.user_id = ?')
      .get(eventId, userId) as { first_name: string; last_name: string } | undefined;
    if (!member) throw notFound('Ce membre ne fait pas partie de l’équipe.');
    db.prepare('DELETE FROM event_team WHERE event_id = ? AND user_id = ?').run(eventId, userId);
    logActivity({
      actorId: actor.id,
      action: 'event.team_removed',
      entityType: 'event',
      entityId: eventId,
      eventId,
      summary: `${actor.firstName} ${actor.lastName} a retiré ${fullName(member)} de l’équipe de « ${event.name} »`,
    });
    res.json({ team: getTeam(eventId) });
  }),
);

