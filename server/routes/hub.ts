import { Router } from 'express';
import { authMiddleware, getRequestUser } from '../auth';
import { getDb } from '../db';
import { asyncHandler, badRequest, conflict, forbidden, logActivity, notFound, nowIso, parseId, validate } from '../utils';
import { ideaConvertSchema, ideaSchema, meetingSchema, publicationSchema } from '../../shared/schemas';

export const ideasRouter = Router();
export const meetingsRouter = Router();
export const publicationsRouter = Router();
for (const router of [ideasRouter, meetingsRouter, publicationsRouter]) router.use(authMiddleware);

type Row = Record<string, any>;

// ------------------------------ Boîte à idées ------------------------------

function listIdeas(userId: number) {
  const db = getDb();
  const comments = db
    .prepare('SELECT c.id, c.idea_id AS ideaId, c.author_id AS authorId, c.body, c.created_at AS createdAt, u.first_name AS authorName FROM idea_comments c LEFT JOIN users u ON u.id = c.author_id ORDER BY c.id')
    .all() as Row[];
  const votes = db.prepare('SELECT v.idea_id AS ideaId, v.user_id AS userId, u.first_name AS name FROM idea_votes v JOIN users u ON u.id = v.user_id').all() as Row[];
  const rows = db
    .prepare('SELECT i.*, u.first_name AS author_name FROM ideas i LEFT JOIN users u ON u.id = i.author_id ORDER BY i.created_at DESC, i.id DESC')
    .all() as Row[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    category: r.category,
    status: r.status,
    authorName: r.author_name,
    eventId: r.event_id,
    createdAt: r.created_at,
    voters: votes.filter((v) => v.ideaId === r.id).map((v) => v.name),
    voted: votes.some((v) => v.ideaId === r.id && v.userId === userId),
    comments: comments.filter((c) => c.ideaId === r.id),
  }));
}

function getIdea(id: number): Row {
  const idea = getDb().prepare('SELECT * FROM ideas WHERE id = ?').get(id) as Row | undefined;
  if (!idea) throw notFound('Idée introuvable.');
  return idea;
}

const sendIdeas = (req: any, res: any, status = 200) => res.status(status).json({ ideas: listIdeas(getRequestUser(req).id) });

ideasRouter.get('/', (req, res) => sendIdeas(req, res));

ideasRouter.post('/', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const data = validate(ideaSchema, req.body);
  const now = nowIso();
  const result = getDb()
    .prepare('INSERT INTO ideas (title, description, category, status, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(data.title, data.description, data.category, data.status, actor.id, now, now);
  logActivity({ actorId: actor.id, action: 'idea.created', entityType: 'idea', entityId: Number(result.lastInsertRowid), summary: `${actor.firstName} a proposé l’idée « ${data.title} »` });
  sendIdeas(req, res, 201);
}));

ideasRouter.patch('/:id', asyncHandler((req, res) => {
  const idea = getIdea(parseId(req.params.id));
  const data = validate(ideaSchema, req.body);
  getDb()
    .prepare('UPDATE ideas SET title = ?, description = ?, category = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(data.title, data.description, data.category, data.status, nowIso(), idea.id);
  sendIdeas(req, res);
}));

ideasRouter.delete('/:id', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const idea = getIdea(parseId(req.params.id));
  getDb().prepare('DELETE FROM ideas WHERE id = ?').run(idea.id);
  logActivity({ actorId: actor.id, action: 'idea.deleted', entityType: 'idea', entityId: idea.id, summary: `${actor.firstName} a supprimé l’idée « ${idea.title} »` });
  sendIdeas(req, res);
}));

ideasRouter.post('/:id/vote', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const idea = getIdea(parseId(req.params.id));
  const db = getDb();
  const removed = db.prepare('DELETE FROM idea_votes WHERE idea_id = ? AND user_id = ?').run(idea.id, actor.id).changes;
  if (!removed) db.prepare('INSERT INTO idea_votes (idea_id, user_id) VALUES (?, ?)').run(idea.id, actor.id);
  sendIdeas(req, res);
}));

ideasRouter.post('/:id/comments', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const idea = getIdea(parseId(req.params.id));
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
  if (!body) throw badRequest('Le commentaire ne peut pas être vide.');
  getDb().prepare('INSERT INTO idea_comments (idea_id, author_id, body, created_at) VALUES (?, ?, ?, ?)').run(idea.id, actor.id, body, nowIso());
  sendIdeas(req, res, 201);
}));

ideasRouter.delete('/:id/comments/:commentId', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const comment = getDb().prepare('SELECT author_id FROM idea_comments WHERE id = ? AND idea_id = ?').get(parseId(req.params.commentId), parseId(req.params.id)) as Row | undefined;
  if (!comment) throw notFound('Commentaire introuvable.');
  if (comment.author_id !== actor.id) throw forbidden('Vous ne pouvez supprimer que vos propres commentaires.');
  getDb().prepare('DELETE FROM idea_comments WHERE id = ?').run(parseId(req.params.commentId));
  sendIdeas(req, res);
}));

ideasRouter.post('/:id/convert', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const idea = getIdea(parseId(req.params.id));
  if (idea.event_id) throw conflict('Cette idée est déjà devenue un événement.');
  const data = validate(ideaConvertSchema, req.body);
  if (Date.parse(data.endAt) < Date.parse(data.startAt)) throw badRequest('La date de fin doit être postérieure à la date de début.');
  const db = getDb();
  const convert = db.transaction(() => {
    const now = nowIso();
    const eventId = Number(
      db.prepare(
        `INSERT INTO events (name, description, location, start_at, end_at, status, manager_id, created_by, created_at, updated_at)
         VALUES (?, ?, '', ?, ?, 'draft', ?, ?, ?, ?)`,
      ).run(idea.title, idea.description, new Date(data.startAt).toISOString(), new Date(data.endAt).toISOString(), actor.id, actor.id, now, now).lastInsertRowid,
    );
    const phase = db.prepare(`INSERT INTO event_phases (event_id, name, description, position, created_at, updated_at) VALUES (?, ?, '', ?, ?, ?)`);
    ['Préparation', 'Jour J', 'Bilan'].forEach((name, i) => phase.run(eventId, name, i, now, now));
    db.prepare("UPDATE ideas SET status = 'realisee', event_id = ?, updated_at = ? WHERE id = ?").run(eventId, now, idea.id);
    logActivity({ actorId: actor.id, action: 'event.created', entityType: 'event', entityId: eventId, eventId, summary: `${actor.firstName} a transformé l’idée « ${idea.title} » en événement` });
    return eventId;
  });
  res.status(201).json({ eventId: convert() });
}));

// ------------------------------ Réunions ------------------------------

function listMeetings() {
  return getDb()
    .prepare('SELECT id, title, start_at AS startAt, location, notes, event_id AS eventId FROM meetings ORDER BY start_at')
    .all();
}

const meetingValues = (d: any) => [d.title, new Date(d.startAt).toISOString(), d.location, d.notes, d.eventId ?? null];

meetingsRouter.get('/', (_req, res) => res.json({ meetings: listMeetings() }));

meetingsRouter.post('/', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const data = validate(meetingSchema, req.body);
  const now = nowIso();
  getDb()
    .prepare('INSERT INTO meetings (title, start_at, location, notes, event_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...meetingValues(data), actor.id, now, now);
  logActivity({ actorId: actor.id, action: 'meeting.created', entityType: 'meeting', summary: `${actor.firstName} a planifié « ${data.title} »` });
  res.status(201).json({ meetings: listMeetings() });
}));

meetingsRouter.patch('/:id', asyncHandler((req, res) => {
  const id = parseId(req.params.id);
  const data = validate(meetingSchema, req.body);
  const result = getDb()
    .prepare('UPDATE meetings SET title = ?, start_at = ?, location = ?, notes = ?, event_id = ?, updated_at = ? WHERE id = ?')
    .run(...meetingValues(data), nowIso(), id);
  if (!result.changes) throw notFound('Réunion introuvable.');
  res.json({ meetings: listMeetings() });
}));

meetingsRouter.delete('/:id', asyncHandler((req, res) => {
  getDb().prepare('DELETE FROM meetings WHERE id = ?').run(parseId(req.params.id));
  res.json({ meetings: listMeetings() });
}));

// ------------------------------ Publications ------------------------------

function listPublications(eventId: number | null) {
  return getDb()
    .prepare(
      `SELECT p.id, p.event_id AS eventId, p.title, p.network, p.publish_on AS publishOn, p.status, p.owner_id AS ownerId,
              p.link, p.notes, u.first_name AS ownerName
       FROM publications p LEFT JOIN users u ON u.id = p.owner_id
       WHERE (? IS NULL OR p.event_id = ?) ORDER BY p.publish_on IS NULL, p.publish_on, p.id`,
    )
    .all(eventId, eventId);
}

const publicationValues = (d: any) => [d.eventId ?? null, d.title, d.network, d.publishOn ?? null, d.status, d.ownerId ?? null, d.link, d.notes];
const scopeOf = (req: any) => (req.query.eventId ? parseId(req.query.eventId) : null);

publicationsRouter.get('/', asyncHandler((req, res) => {
  res.json({ publications: listPublications(scopeOf(req)) });
}));

publicationsRouter.post('/', asyncHandler((req, res) => {
  const data = validate(publicationSchema, req.body);
  const now = nowIso();
  getDb()
    .prepare('INSERT INTO publications (event_id, title, network, publish_on, status, owner_id, link, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...publicationValues(data), now, now);
  res.status(201).json({ publications: listPublications(data.eventId ?? null) });
}));

publicationsRouter.patch('/:id', asyncHandler((req, res) => {
  const id = parseId(req.params.id);
  const data = validate(publicationSchema, req.body);
  const result = getDb()
    .prepare('UPDATE publications SET event_id = ?, title = ?, network = ?, publish_on = ?, status = ?, owner_id = ?, link = ?, notes = ?, updated_at = ? WHERE id = ?')
    .run(...publicationValues(data), nowIso(), id);
  if (!result.changes) throw notFound('Publication introuvable.');
  res.json({ publications: listPublications(data.eventId ?? null) });
}));

publicationsRouter.delete('/:id', asyncHandler((req, res) => {
  getDb().prepare('DELETE FROM publications WHERE id = ?').run(parseId(req.params.id));
  res.json({ ok: true });
}));
