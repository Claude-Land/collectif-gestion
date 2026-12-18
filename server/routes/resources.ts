import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, getRequestUser, requireAnyPerm, requirePerm } from '../auth';
import { canViewEvent, hasPerm } from '../access';
import { getDb } from '../db';
import {
  asyncHandler,
  badRequest,
  conflict,
  forbidden,
  logActivity,
  notFound,
  notify,
  nowIso,
  parseId,
  validate,
} from '../utils';
import {
  contactSchema,
  contactUpdateSchema,
  providerSchema,
  providerUpdateSchema,
  reservationCreateSchema,
  reservationUpdateSchema,
  resourceCreateSchema,
  resourceUpdateSchema,
  venueSchema,
  venueUpdateSchema,
} from '../../shared/schemas';

export const resourcesRouter = Router();
export const reservationsRouter = Router();
export const venuesRouter = Router();
export const providersRouter = Router();
export const contactsRouter = Router();

for (const router of [resourcesRouter, reservationsRouter, venuesRouter, providersRouter, contactsRouter]) {
  router.use(authMiddleware);
}

// ------------------------------ Matériel ------------------------------

function usedNowByResource(now: string): Map<number, number> {
  const rows = getDb()
    .prepare(
      `SELECT resource_id, COALESCE(SUM(quantity), 0) AS qty FROM reservations
       WHERE status = 'checked_out' OR (status = 'reserved' AND start_at <= ? AND end_at > ?)
       GROUP BY resource_id`,
    )
    .all(now, now) as { resource_id: number; qty: number }[];
  return new Map(rows.map((r) => [r.resource_id, r.qty]));
}

function serializeResource(row: Record<string, any>, usedNow: number, activeReservations: number) {
  const total = Number(row.quantity_total);
  const availableNow = row.status === 'active' ? Math.max(0, total - usedNow) : 0;
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    quantityTotal: total,
    condition: row.condition,
    status: row.status,
    serialNumber: row.serial_number,
    purchaseDate: row.purchase_date,
    purchaseValueCents: row.purchase_value_cents,
    storageLocation: row.storage_location,
    availableNow,
    usedNow,
    activeReservations,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getResource(id: number) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM resources WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!row) return null;
  const now = nowIso();
  const usedNow = usedNowByResource(now).get(id) ?? 0;
  const activeReservations = (
    db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE resource_id = ? AND status IN ('reserved', 'checked_out')").get(id) as { c: number }
  ).c;
  return serializeResource(row, usedNow, activeReservations);
}

function reservedQuantity(resourceId: number, startAt: string, endAt: string, excludeId?: number): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(quantity), 0) AS qty FROM reservations
       WHERE resource_id = ? AND status IN ('reserved', 'checked_out') AND id <> ?
         AND (status = 'checked_out' OR (start_at < ? AND end_at > ?))`,
    )
    .get(resourceId, excludeId ?? 0, endAt, startAt) as { qty: number };
  return Number(row.qty);
}

/** Charge maximale simultanée du matériel (les sorties non retournées comptent toujours). */
function maxLoad(resourceId: number): number {
  const db = getDb();
  const rows = db
    .prepare("SELECT quantity, start_at, end_at, status FROM reservations WHERE resource_id = ? AND status IN ('reserved', 'checked_out')")
    .all(resourceId) as { quantity: number; start_at: string; end_at: string; status: string }[];
  if (!rows.length) return 0;
  let checkedOut = 0;
  const reserved = rows.filter((r) => r.status === 'reserved');
  for (const r of rows) if (r.status === 'checked_out') checkedOut += r.quantity;
  const points = new Set<number>([Date.now()]);
  for (const r of reserved) points.add(new Date(r.start_at).getTime());
  let max = 0;
  for (const point of points) {
    const isoPoint = new Date(point).toISOString();
    let load = checkedOut;
    for (const r of reserved) {
      if (r.start_at <= isoPoint && r.end_at > isoPoint) load += r.quantity;
    }
    if (load > max) max = load;
  }
  return max;
}

const resourceListQuery = z.object({
  category: z.string().max(40).optional(),
  status: z.enum(['active', 'maintenance', 'retired']).optional(),
  search: z.string().max(160).optional(),
});

resourcesRouter.get('/', requirePerm('resources.view'), (req, res) => {
  const query = validate(resourceListQuery, req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.category) {
    where.push('category = ?');
    params.push(query.category);
  }
  if (query.status) {
    where.push('status = ?');
    params.push(query.status);
  }
  if (query.search) {
    where.push('(name LIKE ? OR description LIKE ? OR serial_number LIKE ? OR storage_location LIKE ?)');
    const like = `%${query.search}%`;
    params.push(like, like, like, like);
  }
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM resources ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY name COLLATE NOCASE`)
    .all(...params) as Record<string, any>[];
  const used = usedNowByResource(nowIso());
  const counts = db
    .prepare("SELECT resource_id, COUNT(*) AS c FROM reservations WHERE status IN ('reserved', 'checked_out') GROUP BY resource_id")
    .all() as { resource_id: number; c: number }[];
  const countMap = new Map(counts.map((c) => [c.resource_id, c.c]));
  res.json({
    resources: rows.map((r) => serializeResource(r, used.get(r.id) ?? 0, countMap.get(r.id) ?? 0)),
  });
});

resourcesRouter.post(
  '/',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(resourceCreateSchema, req.body);
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO resources (name, category, description, quantity_total, condition, status, serial_number, purchase_date, purchase_value_cents, storage_location, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          data.name,
          data.category,
          data.description,
          data.quantityTotal,
          data.condition,
          data.status,
          data.serialNumber,
          data.purchaseDate ?? null,
          data.purchaseValueCents ?? null,
          data.storageLocation,
          now,
          now,
        );
      const id = Number(result.lastInsertRowid);
      logActivity({
        actorId: actor.id,
        action: 'resource.created',
        entityType: 'resource',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a ajouté « ${data.name} » (${data.quantityTotal}) à l’inventaire`,
      });
      return id;
    });
    const id = create();
    res.status(201).json({ resource: getResource(id) });
  }),
);

resourcesRouter.patch(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM resources WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Matériel introuvable.');
    const data = validate(resourceUpdateSchema, req.body);
    if (data.quantityTotal !== undefined && data.quantityTotal !== existing.quantity_total) {
      const load = maxLoad(id);
      if (data.quantityTotal < load) {
        throw conflict(`Impossible de réduire la quantité à ${data.quantityTotal} : ${load} unité(s) sont déjà réservées ou sorties.`);
      }
    }
    const update = db.transaction(() => {
      const map: [string, unknown][] = [
        ['name', data.name],
        ['category', data.category],
        ['description', data.description],
        ['quantity_total', data.quantityTotal],
        ['condition', data.condition],
        ['status', data.status],
        ['serial_number', data.serialNumber],
        ['purchase_date', data.purchaseDate],
        ['purchase_value_cents', data.purchaseValueCents],
        ['storage_location', data.storageLocation],
      ];
      const fields: string[] = [];
      const params: unknown[] = [];
      for (const [col, value] of map) {
        if (value !== undefined) {
          fields.push(`${col} = ?`);
          params.push(value);
        }
      }
      fields.push('updated_at = ?');
      params.push(nowIso());
      db.prepare(`UPDATE resources SET ${fields.join(', ')} WHERE id = ?`).run(...params, id);
      logActivity({
        actorId: actor.id,
        action: 'resource.updated',
        entityType: 'resource',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a modifié le matériel « ${data.name ?? existing.name} »`,
      });
    });
    update();
    res.json({ resource: getResource(id) });
  }),
);

resourcesRouter.delete(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM resources WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Matériel introuvable.');
    const active = (
      db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE resource_id = ? AND status IN ('reserved', 'checked_out')").get(id) as { c: number }
    ).c;
    if (active > 0) throw conflict('Ce matériel possède des réservations actives. Annulez-les ou retournez-le avant suppression.');
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM resources WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'resource.deleted',
        entityType: 'resource',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé le matériel « ${existing.name} » de l’inventaire`,
      });
    });
    remove();
    res.json({ ok: true });
  }),
);

const availabilityQuery = z.object({ start: z.string().min(10), end: z.string().min(10) });

resourcesRouter.get('/:id/availability', requirePerm('resources.view'), (req, res) => {
  const id = parseId(req.params.id);
  const query = validate(availabilityQuery, req.query);
  const start = new Date(query.start);
  const end = new Date(query.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw badRequest('Période de réservation invalide.');
  }
  const resource = getDb().prepare('SELECT * FROM resources WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!resource) throw notFound('Matériel introuvable.');
  const reserved = reservedQuantity(id, start.toISOString(), end.toISOString());
  const available = resource.status === 'active' ? Math.max(0, resource.quantity_total - reserved) : 0;
  res.json({
    resourceId: id,
    quantityTotal: resource.quantity_total,
    reserved,
    available,
    status: resource.status,
    isActive: resource.status === 'active',
  });
});

// ------------------------------ Réservations ------------------------------

function serializeReservation(row: Record<string, any>) {
  const now = nowIso();
  return {
    id: row.id,
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    resourceCategory: row.resource_category,
    quantity: row.quantity,
    eventId: row.event_id ?? null,
    eventName: row.event_name ?? null,
    reservedById: row.reserved_by ?? null,
    reservedByName: row.reserved_by ? `${row.reserved_by_first_name} ${row.reserved_by_last_name}` : null,
    startAt: row.start_at,
    endAt: row.end_at,
    status: row.status,
    notes: row.notes,
    checkedOutAt: row.checked_out_at ?? null,
    returnedAt: row.returned_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isOverdue: (row.status === 'reserved' || row.status === 'checked_out') && row.end_at < now,
  };
}

const reservationSelect = `SELECT r.*, res.name AS resource_name, res.category AS resource_category,
  e.name AS event_name, u.first_name AS reserved_by_first_name, u.last_name AS reserved_by_last_name
  FROM reservations r JOIN resources res ON res.id = r.resource_id
  LEFT JOIN events e ON e.id = r.event_id LEFT JOIN users u ON u.id = r.reserved_by`;

function getReservation(id: number) {
  const row = getDb().prepare(`${reservationSelect} WHERE r.id = ?`).get(id) as Record<string, any> | undefined;
  return row ? serializeReservation(row) : null;
}

const reservationListQuery = z.object({
  eventId: z.coerce.number().int().positive().optional(),
  resourceId: z.coerce.number().int().positive().optional(),
  status: z.enum(['reserved', 'checked_out', 'returned', 'cancelled']).optional(),
});

reservationsRouter.get('/', requirePerm('resources.view'), (req, res) => {
  const user = getRequestUser(req);
  const query = validate(reservationListQuery, req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.eventId) {
    if (!canViewEvent(user, query.eventId)) throw forbidden();
    where.push('r.event_id = ?');
    params.push(query.eventId);
  }
  if (query.resourceId) {
    where.push('r.resource_id = ?');
    params.push(query.resourceId);
  }
  if (query.status) {
    where.push('r.status = ?');
    params.push(query.status);
  }
  const rows = getDb()
    .prepare(`${reservationSelect} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY r.start_at DESC, r.id DESC`)
    .all(...params) as Record<string, any>[];
  res.json({
    reservations: rows.map(serializeReservation),
    canManageAny: hasPerm(user, 'resources.manage'),
  });
});

reservationsRouter.post(
  '/',
  requireAnyPerm('resources.reserve', 'resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(reservationCreateSchema, req.body);
    const db = getDb();
    const resource = db.prepare('SELECT * FROM resources WHERE id = ?').get(data.resourceId) as Record<string, any> | undefined;
    if (!resource) throw badRequest('Matériel introuvable.');
    if (resource.status !== 'active') throw conflict('Ce matériel n’est pas disponible (maintenance ou retiré).');
    const startAt = new Date(data.startAt).toISOString();
    const endAt = new Date(data.endAt).toISOString();
    if (data.eventId) {
      if (!canViewEvent(actor, data.eventId)) throw badRequest('Événement introuvable ou non accessible.');
    }
    const create = db.transaction(() => {
      const reserved = reservedQuantity(data.resourceId, startAt, endAt);
      const available = resource.quantity_total - reserved;
      if (data.quantity > available) {
        throw conflict(
          available <= 0
            ? 'Aucune unité de ce matériel n’est disponible sur cette période.'
            : `Quantité indisponible : seulement ${available} unité(s) libre(s) sur cette période.`,
          { available },
        );
      }
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO reservations (resource_id, event_id, reserved_by, quantity, start_at, end_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?, ?, ?)`,
        )
        .run(data.resourceId, data.eventId ?? null, actor.id, data.quantity, startAt, endAt, data.notes, now, now);
      const id = Number(result.lastInsertRowid);
      const eventName = data.eventId
        ? (db.prepare('SELECT name FROM events WHERE id = ?').get(data.eventId) as { name: string } | undefined)?.name
        : null;
      logActivity({
        actorId: actor.id,
        action: 'reservation.created',
        entityType: 'reservation',
        entityId: id,
        eventId: data.eventId ?? null,
        summary: `${actor.firstName} ${actor.lastName} a réservé ${data.quantity} × « ${resource.name} »${eventName ? ` pour « ${eventName} »` : ''}`,
      });
      if (data.eventId && eventName) {
        const manager = db.prepare('SELECT manager_id FROM events WHERE id = ?').get(data.eventId) as { manager_id: number | null } | undefined;
        if (manager?.manager_id && manager.manager_id !== actor.id) {
          notify({
            userId: manager.manager_id,
            type: 'reservation',
            title: 'Matériel réservé pour un événement',
            body: `${actor.firstName} ${actor.lastName} a réservé ${data.quantity} × ${resource.name} pour « ${eventName} ».`,
            link: `/evenements/${data.eventId}?tab=materiel`,
          });
        }
      }
      return id;
    });
    const id = create();
    res.status(201).json({ reservation: getReservation(id) });
  }),
);

function assertReservationManager(actor: { id: number; permissions: string[] }, row: Record<string, any>): void {
  if (row.reserved_by !== actor.id && !hasPerm(actor as any, 'resources.manage')) {
    throw forbidden('Seul l’auteur de la réservation ou un gestionnaire des ressources peut la modifier.');
  }
}

reservationsRouter.patch(
  '/:id',
  requireAnyPerm('resources.reserve', 'resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Réservation introuvable.');
    assertReservationManager(actor, existing);
    if (existing.status !== 'reserved') throw conflict('Seule une réservation au statut « Réservé » peut être modifiée.');
    const data = validate(reservationUpdateSchema, req.body);
    const resourceId = data.resourceId ?? existing.resource_id;
    const resource = db.prepare('SELECT * FROM resources WHERE id = ?').get(resourceId) as Record<string, any> | undefined;
    if (!resource) throw badRequest('Matériel introuvable.');
    if (resource.status !== 'active') throw conflict('Ce matériel n’est pas disponible (maintenance ou retiré).');
    const startAt = data.startAt ? new Date(data.startAt).toISOString() : existing.start_at;
    const endAt = data.endAt ? new Date(data.endAt).toISOString() : existing.end_at;
    if (endAt <= startAt) throw badRequest('La fin de réservation doit être après le début.');
    const quantity = data.quantity ?? existing.quantity;
    const eventId = data.eventId !== undefined ? data.eventId : existing.event_id;
    if (eventId && !canViewEvent(actor, eventId)) throw badRequest('Événement introuvable ou non accessible.');
    const notes = data.notes ?? existing.notes;
    const update = db.transaction(() => {
      const reserved = reservedQuantity(resourceId, startAt, endAt, id);
      const available = resource.quantity_total - reserved;
      if (quantity > available) {
        throw conflict(
          available <= 0
            ? 'Aucune unité de ce matériel n’est disponible sur cette période.'
            : `Quantité indisponible : seulement ${available} unité(s) libre(s) sur cette période.`,
          { available },
        );
      }
      db.prepare(
        'UPDATE reservations SET resource_id = ?, event_id = ?, quantity = ?, start_at = ?, end_at = ?, notes = ?, updated_at = ? WHERE id = ?',
      ).run(resourceId, eventId ?? null, quantity, startAt, endAt, notes, nowIso(), id);
      logActivity({
        actorId: actor.id,
        action: 'reservation.updated',
        entityType: 'reservation',
        entityId: id,
        eventId: eventId ?? null,
        summary: `${actor.firstName} ${actor.lastName} a modifié la réservation de ${quantity} × « ${resource.name} »`,
      });
    });
    update();
    res.json({ reservation: getReservation(id) });
  }),
);

function transitionReservation(
  req: Parameters<Parameters<typeof asyncHandler>[0]>[0],
  id: number,
  action: 'checkout' | 'return' | 'cancel',
) {
  const actor = getRequestUser(req);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!existing) throw notFound('Réservation introuvable.');
  assertReservationManager(actor, existing);
  const resource = db.prepare('SELECT * FROM resources WHERE id = ?').get(existing.resource_id) as Record<string, any>;
  const tx = db.transaction(() => {
    const now = nowIso();
    if (action === 'checkout') {
      if (existing.status !== 'reserved') throw conflict('Seule une réservation « Réservé » peut être sortie.');
      if (resource.status !== 'active') throw conflict('Ce matériel est en maintenance ou retiré : sortie impossible.');
      db.prepare("UPDATE reservations SET status = 'checked_out', checked_out_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      logActivity({
        actorId: actor.id,
        action: 'reservation.checked_out',
        entityType: 'reservation',
        entityId: id,
        eventId: existing.event_id ?? null,
        summary: `${actor.firstName} ${actor.lastName} a enregistré la sortie de ${existing.quantity} × « ${resource.name} »`,
      });
    } else if (action === 'return') {
      if (existing.status !== 'checked_out') throw conflict('Seul un matériel sorti peut être marqué comme retourné.');
      db.prepare("UPDATE reservations SET status = 'returned', returned_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
      logActivity({
        actorId: actor.id,
        action: 'reservation.returned',
        entityType: 'reservation',
        entityId: id,
        eventId: existing.event_id ?? null,
        summary: `${actor.firstName} ${actor.lastName} a enregistré le retour de ${existing.quantity} × « ${resource.name} »`,
      });
    } else {
      if (existing.status !== 'reserved') throw conflict('Seule une réservation « Réservé » peut être annulée.');
      db.prepare("UPDATE reservations SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, id);
      logActivity({
        actorId: actor.id,
        action: 'reservation.cancelled',
        entityType: 'reservation',
        entityId: id,
        eventId: existing.event_id ?? null,
        summary: `${actor.firstName} ${actor.lastName} a annulé la réservation de ${existing.quantity} × « ${resource.name} »`,
      });
    }
  });
  tx.immediate();
}

for (const action of ['checkout', 'return', 'cancel'] as const) {
  reservationsRouter.post(
    `/:id/${action}`,
    requireAnyPerm('resources.reserve', 'resources.manage'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      transitionReservation(req, id, action);
      res.json({ reservation: getReservation(id) });
    }),
  );
}

// ------------------------------ Lieux, prestataires, contacts ------------------------------

function serializeVenue(row: Record<string, any>) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    capacity: row.capacity,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

venuesRouter.get('/', requirePerm('resources.view'), (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM venues ORDER BY name COLLATE NOCASE').all() as Record<string, any>[];
  res.json({ venues: rows.map(serializeVenue) });
});

venuesRouter.post(
  '/',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(venueSchema, req.body);
    const db = getDb();
    const now = nowIso();
    const result = db
      .prepare(
        `INSERT INTO venues (name, address, capacity, contact_name, email, phone, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(data.name, data.address, data.capacity ?? null, data.contactName, data.email, data.phone, data.notes, now, now);
    const id = Number(result.lastInsertRowid);
    logActivity({
      actorId: actor.id,
      action: 'venue.created',
      entityType: 'venue',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a ajouté le lieu « ${data.name} »`,
    });
    res.status(201).json({ venue: serializeVenue(db.prepare('SELECT * FROM venues WHERE id = ?').get(id) as any) });
  }),
);

venuesRouter.patch(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM venues WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Lieu introuvable.');
    const data = validate(venueUpdateSchema, req.body);
    db.prepare(
      `UPDATE venues SET name = ?, address = ?, capacity = ?, contact_name = ?, email = ?, phone = ?, notes = ?, updated_at = ? WHERE id = ?`,
    ).run(
      data.name ?? existing.name,
      data.address ?? existing.address,
      data.capacity !== undefined ? data.capacity : existing.capacity,
      data.contactName !== undefined ? data.contactName : existing.contact_name,
      data.email !== undefined ? data.email : existing.email,
      data.phone !== undefined ? data.phone : existing.phone,
      data.notes ?? existing.notes,
      nowIso(),
      id,
    );
    logActivity({
      actorId: actor.id,
      action: 'venue.updated',
      entityType: 'venue',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a modifié le lieu « ${data.name ?? existing.name} »`,
    });
    res.json({ venue: serializeVenue(db.prepare('SELECT * FROM venues WHERE id = ?').get(id) as any) });
  }),
);

venuesRouter.delete(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM venues WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Lieu introuvable.');
    db.prepare('DELETE FROM venues WHERE id = ?').run(id);
    logActivity({
      actorId: actor.id,
      action: 'venue.deleted',
      entityType: 'venue',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a supprimé le lieu « ${existing.name} »`,
    });
    res.json({ ok: true });
  }),
);

function serializeProvider(row: Record<string, any>) {
  return {
    id: row.id,
    name: row.name,
    service: row.service,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

providersRouter.get('/', requirePerm('resources.view'), (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM providers ORDER BY name COLLATE NOCASE').all() as Record<string, any>[];
  res.json({ providers: rows.map(serializeProvider) });
});

providersRouter.post(
  '/',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(providerSchema, req.body);
    const db = getDb();
    const now = nowIso();
    const result = db
      .prepare(
        `INSERT INTO providers (name, service, contact_name, email, phone, address, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(data.name, data.service, data.contactName, data.email, data.phone, data.address, data.notes, now, now);
    const id = Number(result.lastInsertRowid);
    logActivity({
      actorId: actor.id,
      action: 'provider.created',
      entityType: 'provider',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a ajouté le prestataire « ${data.name} »`,
    });
    res.status(201).json({ provider: serializeProvider(db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as any) });
  }),
);

providersRouter.patch(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Prestataire introuvable.');
    const data = validate(providerUpdateSchema, req.body);
    db.prepare(
      `UPDATE providers SET name = ?, service = ?, contact_name = ?, email = ?, phone = ?, address = ?, notes = ?, updated_at = ? WHERE id = ?`,
    ).run(
      data.name ?? existing.name,
      data.service ?? existing.service,
      data.contactName !== undefined ? data.contactName : existing.contact_name,
      data.email !== undefined ? data.email : existing.email,
      data.phone !== undefined ? data.phone : existing.phone,
      data.address ?? existing.address,
      data.notes ?? existing.notes,
      nowIso(),
      id,
    );
    logActivity({
      actorId: actor.id,
      action: 'provider.updated',
      entityType: 'provider',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a modifié le prestataire « ${data.name ?? existing.name} »`,
    });
    res.json({ provider: serializeProvider(db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as any) });
  }),
);

providersRouter.delete(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Prestataire introuvable.');
    db.prepare('DELETE FROM providers WHERE id = ?').run(id);
    logActivity({
      actorId: actor.id,
      action: 'provider.deleted',
      entityType: 'provider',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a supprimé le prestataire « ${existing.name} »`,
    });
    res.json({ ok: true });
  }),
);

function serializeContact(row: Record<string, any>) {
  return {
    id: row.id,
    name: row.name,
    organization: row.organization,
    roleTitle: row.role_title,
    email: row.email,
    phone: row.phone,
    address: row.address,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

contactsRouter.get('/', requirePerm('resources.view'), (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM contacts ORDER BY name COLLATE NOCASE').all() as Record<string, any>[];
  res.json({ contacts: rows.map(serializeContact) });
});

contactsRouter.post(
  '/',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(contactSchema, req.body);
    const db = getDb();
    const now = nowIso();
    const result = db
      .prepare(
        `INSERT INTO contacts (name, organization, role_title, email, phone, address, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(data.name, data.organization, data.roleTitle, data.email, data.phone, data.address, data.notes, now, now);
    const id = Number(result.lastInsertRowid);
    logActivity({
      actorId: actor.id,
      action: 'contact.created',
      entityType: 'contact',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a ajouté le contact « ${data.name} » à l’annuaire`,
    });
    res.status(201).json({ contact: serializeContact(db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as any) });
  }),
);

contactsRouter.patch(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Contact introuvable.');
    const data = validate(contactUpdateSchema, req.body);
    db.prepare(
      `UPDATE contacts SET name = ?, organization = ?, role_title = ?, email = ?, phone = ?, address = ?, notes = ?, updated_at = ? WHERE id = ?`,
    ).run(
      data.name ?? existing.name,
      data.organization ?? existing.organization,
      data.roleTitle ?? existing.role_title,
      data.email !== undefined ? data.email : existing.email,
      data.phone !== undefined ? data.phone : existing.phone,
      data.address ?? existing.address,
      data.notes ?? existing.notes,
      nowIso(),
      id,
    );
    logActivity({
      actorId: actor.id,
      action: 'contact.updated',
      entityType: 'contact',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a modifié le contact « ${data.name ?? existing.name} »`,
    });
    res.json({ contact: serializeContact(db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as any) });
  }),
);

contactsRouter.delete(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Contact introuvable.');
    db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    logActivity({
      actorId: actor.id,
      action: 'contact.deleted',
      entityType: 'contact',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a supprimé le contact « ${existing.name} » de l’annuaire`,
    });
    res.json({ ok: true });
  }),
);

