import { Router } from 'express';
import { authMiddleware, getRequestUser } from '../auth';
import { getDb } from '../db';
import { asyncHandler, badRequest, conflict, isUniqueError, logActivity, notFound, nowIso, parseId, parseJson, validate } from '../utils';
import { eventFicheSchema, exchangeSchema, ficheSchema } from '../../shared/schemas';

export const networkRouter = Router();
export const eventFichesRouter = Router();
networkRouter.use(authMiddleware);
eventFichesRouter.use(authMiddleware);

type Row = Record<string, any>;

function serializeFiche(row: Row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    categories: parseJson<string[]>(row.categories, []),
    organisation: row.organisation,
    roleTitle: row.role_title,
    email: row.email,
    phone: row.phone,
    website: row.website,
    instagram: row.instagram,
    soundcloud: row.soundcloud,
    links: row.links,
    address: row.address,
    capacity: row.capacity,
    notes: row.notes,
    lastExchange: row.last_exchange ?? null,
    updatedAt: row.updated_at,
  };
}

function getFiche(id: number): Row {
  const row = getDb()
    .prepare('SELECT f.*, (SELECT MAX(happened_on) FROM fiche_exchanges x WHERE x.fiche_id = f.id) AS last_exchange FROM fiches f WHERE f.id = ?')
    .get(id) as Row | undefined;
  if (!row) throw notFound('Fiche introuvable.');
  return row;
}

function ficheDetail(id: number) {
  const db = getDb();
  const exchanges = db
    .prepare(
      `SELECT x.id, x.happened_on AS happenedOn, x.channel, x.summary, u.first_name AS authorName
       FROM fiche_exchanges x LEFT JOIN users u ON u.id = x.author_id WHERE x.fiche_id = ? ORDER BY x.happened_on DESC, x.id DESC`,
    )
    .all(id);
  const events = db
    .prepare(
      `SELECT e.id, e.name, e.start_at AS startAt, ef.role, ef.status FROM event_fiches ef JOIN events e ON e.id = ef.event_id WHERE ef.fiche_id = ?
       UNION ALL SELECT e.id, e.name, e.start_at, 'lieu', 'confirme' FROM events e WHERE e.place_id = ?
       ORDER BY startAt DESC`,
    )
    .all(id, id);
  return { fiche: serializeFiche(getFiche(id)), exchanges, events };
}

const COLUMNS = ['name', 'kind', 'categories', 'organisation', 'role_title', 'email', 'phone', 'website', 'instagram', 'soundcloud', 'links', 'address', 'capacity', 'notes'];
const valuesOf = (data: any) => [
  data.name, data.kind, JSON.stringify(data.categories), data.organisation, data.roleTitle, data.email, data.phone,
  data.website, data.instagram, data.soundcloud, data.links, data.address, data.capacity ?? null, data.notes,
];

networkRouter.get('/', (req, res) => {
  const rows = getDb()
    .prepare('SELECT f.*, (SELECT MAX(happened_on) FROM fiche_exchanges x WHERE x.fiche_id = f.id) AS last_exchange FROM fiches f ORDER BY f.name COLLATE NOCASE')
    .all() as Row[];
  res.json({ fiches: rows.map(serializeFiche) });
});

networkRouter.get('/:id', asyncHandler((req, res) => {
  res.json(ficheDetail(parseId(req.params.id)));
}));

networkRouter.post('/', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const data = validate(ficheSchema, req.body);
  const now = nowIso();
  const result = getDb()
    .prepare(`INSERT INTO fiches (${COLUMNS.join(', ')}, created_at, updated_at) VALUES (${COLUMNS.map(() => '?').join(', ')}, ?, ?)`)
    .run(...valuesOf(data), now, now);
  const id = Number(result.lastInsertRowid);
  logActivity({ actorId: actor.id, action: 'fiche.created', entityType: 'fiche', entityId: id, summary: `${actor.firstName} a ajouté « ${data.name} » au réseau` });
  res.status(201).json(ficheDetail(id));
}));

networkRouter.patch('/:id', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const id = parseId(req.params.id);
  getFiche(id);
  const data = validate(ficheSchema, req.body);
  getDb()
    .prepare(`UPDATE fiches SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...valuesOf(data), nowIso(), id);
  logActivity({ actorId: actor.id, action: 'fiche.updated', entityType: 'fiche', entityId: id, summary: `${actor.firstName} a mis à jour la fiche « ${data.name} »` });
  res.json(ficheDetail(id));
}));

networkRouter.delete('/:id', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const id = parseId(req.params.id);
  const fiche = getFiche(id);
  const linked = (getDb()
    .prepare('SELECT (SELECT COUNT(*) FROM event_fiches WHERE fiche_id = ?) + (SELECT COUNT(*) FROM events WHERE place_id = ?) AS c')
    .get(id, id) as { c: number }).c;
  if (linked) throw conflict('Cette fiche est liée à au moins un événement. Retirez-la d’abord des événements concernés.');
  getDb().prepare('DELETE FROM fiches WHERE id = ?').run(id);
  logActivity({ actorId: actor.id, action: 'fiche.deleted', entityType: 'fiche', entityId: id, summary: `${actor.firstName} a supprimé la fiche « ${fiche.name} »` });
  res.json({ ok: true });
}));

networkRouter.post('/:id/exchanges', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const id = parseId(req.params.id);
  getFiche(id);
  const data = validate(exchangeSchema, req.body);
  getDb()
    .prepare('INSERT INTO fiche_exchanges (fiche_id, author_id, happened_on, channel, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, actor.id, data.happenedOn, data.channel, data.summary, nowIso());
  res.status(201).json(ficheDetail(id));
}));

networkRouter.delete('/:id/exchanges/:exchangeId', asyncHandler((req, res) => {
  const id = parseId(req.params.id);
  getDb().prepare('DELETE FROM fiche_exchanges WHERE id = ? AND fiche_id = ?').run(parseId(req.params.exchangeId), id);
  res.json(ficheDetail(id));
}));

// ------------------------------ Liens événement ↔ réseau ------------------------------

function assertEvent(id: number): Row {
  const event = getDb().prepare('SELECT id, name FROM events WHERE id = ?').get(id) as Row | undefined;
  if (!event) throw notFound('Événement introuvable.');
  return event;
}

function eventLinks(eventId: number) {
  const rows = getDb()
    .prepare(
      `SELECT ef.*, f.name, f.organisation, f.email, f.phone, f.instagram, f.soundcloud
       FROM event_fiches ef JOIN fiches f ON f.id = ef.fiche_id WHERE ef.event_id = ?
       ORDER BY ef.set_start IS NULL, ef.set_start, f.name COLLATE NOCASE`,
    )
    .all(eventId) as Row[];
  return rows.map((r) => ({
    id: r.id, ficheId: r.fiche_id, role: r.role, status: r.status, feeCents: r.fee_cents, setStart: r.set_start,
    setEnd: r.set_end, notes: r.notes, name: r.name, organisation: r.organisation, email: r.email, phone: r.phone,
    instagram: r.instagram, soundcloud: r.soundcloud,
  }));
}

const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null);

function checkSet(data: { setStart?: string | null; setEnd?: string | null }) {
  if (data.setStart && data.setEnd && Date.parse(data.setEnd) <= Date.parse(data.setStart)) {
    throw badRequest('La fin du set doit être après son début.');
  }
}

eventFichesRouter.get('/', asyncHandler((req, res) => {
  const eventId = parseId(req.query.eventId);
  assertEvent(eventId);
  res.json({ links: eventLinks(eventId) });
}));

eventFichesRouter.post('/', asyncHandler((req, res) => {
  const actor = getRequestUser(req);
  const eventId = parseId(req.query.eventId);
  const event = assertEvent(eventId);
  const data = validate(eventFicheSchema, req.body);
  checkSet(data);
  const fiche = getFiche(data.ficheId);
  try {
    getDb()
      .prepare('INSERT INTO event_fiches (event_id, fiche_id, role, status, fee_cents, set_start, set_end, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(eventId, data.ficheId, data.role, data.status, data.feeCents ?? null, iso(data.setStart), iso(data.setEnd), data.notes, nowIso());
  } catch (error) {
    if (isUniqueError(error)) throw conflict('Cette fiche est déjà liée à l’événement avec ce rôle.');
    throw error;
  }
  logActivity({ actorId: actor.id, action: 'event.fiche_added', entityType: 'event', entityId: eventId, eventId, summary: `${actor.firstName} a ajouté « ${fiche.name} » à « ${event.name} »` });
  res.status(201).json({ links: eventLinks(eventId) });
}));

function getLink(id: number): Row {
  const link = getDb().prepare('SELECT * FROM event_fiches WHERE id = ?').get(id) as Row | undefined;
  if (!link) throw notFound('Lien introuvable.');
  return link;
}

eventFichesRouter.patch('/:id', asyncHandler((req, res) => {
  const link = getLink(parseId(req.params.id));
  const data = validate(eventFicheSchema, { ...req.body, ficheId: link.fiche_id, role: link.role });
  checkSet(data);
  getDb()
    .prepare('UPDATE event_fiches SET status = ?, fee_cents = ?, set_start = ?, set_end = ?, notes = ? WHERE id = ?')
    .run(data.status, data.feeCents ?? null, iso(data.setStart), iso(data.setEnd), data.notes, link.id);
  res.json({ links: eventLinks(link.event_id) });
}));

eventFichesRouter.delete('/:id', asyncHandler((req, res) => {
  const link = getLink(parseId(req.params.id));
  getDb().prepare('DELETE FROM event_fiches WHERE id = ?').run(link.id);
  res.json({ links: eventLinks(link.event_id) });
}));
