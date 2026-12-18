import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import {
  canViewEvent,
  eventVisibilityScope,
  getEventRow,
  getFinanceEntryRow,
  hasPerm,
} from '../access';
import { getConfig } from '../config';
import { getDb } from '../db';
import { listAttachments } from '../content';
import {
  asyncHandler,
  conflict,
  forbidden,
  logActivity,
  notFound,
  nowIso,
  parseId,
  todayDate,
  validate,
} from '../utils';
import {
  budgetItemSchema,
  budgetItemUpdateSchema,
  financeEntryCreateSchema,
  financeEntryUpdateSchema,
} from '../../shared/schemas';
import { EVENT_STATUSES, labelFor } from '../../shared/permissions';

export const financeRouter = Router();
financeRouter.use(authMiddleware);

function euros(cents: number): string {
  const value = (cents / 100).toLocaleString('fr-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value} CHF`;
}

function assertEventFinanceView(user: { id: number; permissions: string[] }, eventId: number) {
  if (!hasPerm(user as any, 'finance.view')) throw forbidden();
  if (!canViewEvent(user as any, eventId)) throw notFound('Événement introuvable.');
  const event = getEventRow(eventId);
  if (!event) throw notFound('Événement introuvable.');
  return event;
}

function assertEventFinanceManage(user: { id: number; permissions: string[] }, eventId: number) {
  const event = assertEventFinanceView(user, eventId);
  if (!hasPerm(user as any, 'finance.manage')) throw forbidden();
  return event;
}

function serializeBudgetItem(row: Record<string, any>) {
  return {
    id: row.id,
    eventId: row.event_id,
    category: row.category,
    label: row.label,
    plannedCents: row.planned_cents,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeEntry(row: Record<string, any>, attachments: any[]) {
  const today = todayDate();
  return {
    id: row.id,
    eventId: row.event_id,
    kind: row.kind,
    category: row.category,
    label: row.label,
    amountCents: row.amount_cents,
    entryDate: row.entry_date,
    dueDate: row.due_date ?? null,
    paymentStatus: row.payment_status,
    paidAt: row.paid_at ?? null,
    paymentMethod: row.payment_method ?? null,
    invoiceNumber: row.invoice_number ?? null,
    invoiceDate: row.invoice_date ?? null,
    counterparty: row.counterparty ?? null,
    notes: row.notes,
    createdBy: row.created_by
      ? { id: row.created_by, firstName: row.created_by_first_name, lastName: row.created_by_last_name }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isOverdue: row.payment_status === 'pending' && !!row.due_date && row.due_date < today,
    hasInvoice: !!row.invoice_number,
    attachments,
  };
}

function getEntryWithAttachments(id: number) {
  const row = getDb()
    .prepare(
      `SELECT f.*, u.first_name AS created_by_first_name, u.last_name AS created_by_last_name
       FROM finance_entries f LEFT JOIN users u ON u.id = f.created_by WHERE f.id = ?`,
    )
    .get(id) as Record<string, any> | undefined;
  if (!row) return null;
  return serializeEntry(row, listAttachments('finance_entry', id));
}

function computeFinance(eventId: number) {
  const db = getDb();
  const budgetRows = db
    .prepare('SELECT * FROM budget_items WHERE event_id = ? ORDER BY category COLLATE NOCASE, id')
    .all(eventId) as Record<string, any>[];
  const entryRows = db
    .prepare(
      `SELECT f.*, u.first_name AS created_by_first_name, u.last_name AS created_by_last_name
       FROM finance_entries f LEFT JOIN users u ON u.id = f.created_by
       WHERE f.event_id = ? ORDER BY f.entry_date DESC, f.id DESC`,
    )
    .all(eventId) as Record<string, any>[];
  const attRows = db
    .prepare(
      `SELECT a.entity_id FROM attachments a JOIN finance_entries f ON f.id = a.entity_id
       WHERE a.entity_type = 'finance_entry' AND f.event_id = ?`,
    )
    .all(eventId) as { entity_id: number }[];
  const attachmentsByEntry = new Map<number, any[]>();
  for (const row of [...new Set(attRows.map((a) => a.entity_id))]) {
    attachmentsByEntry.set(row, listAttachments('finance_entry', row));
  }
  const entries = entryRows.map((r) => serializeEntry(r, attachmentsByEntry.get(r.id) ?? []));
  const budgetItems = budgetRows.map(serializeBudgetItem);

  const plannedCents = budgetItems.reduce((s, b) => s + b.plannedCents, 0);
  const expenseCents = entries.filter((e) => e.kind === 'expense').reduce((s, e) => s + e.amountCents, 0);
  const incomeCents = entries.filter((e) => e.kind === 'income').reduce((s, e) => s + e.amountCents, 0);
  const paidExpenseCents = entries.filter((e) => e.kind === 'expense' && e.paymentStatus === 'paid').reduce((s, e) => s + e.amountCents, 0);
  const paidIncomeCents = entries.filter((e) => e.kind === 'income' && e.paymentStatus === 'paid').reduce((s, e) => s + e.amountCents, 0);
  const pendingExpenseCents = expenseCents - paidExpenseCents;
  const pendingIncomeCents = incomeCents - paidIncomeCents;
  const categoryMap = new Map<string, { category: string; plannedCents: number; expenseCents: number; incomeCents: number }>();
  const touch = (category: string) => {
    if (!categoryMap.has(category)) categoryMap.set(category, { category, plannedCents: 0, expenseCents: 0, incomeCents: 0 });
    return categoryMap.get(category)!;
  };
  for (const b of budgetItems) touch(b.category).plannedCents += b.plannedCents;
  for (const e of entries) {
    const c = touch(e.category);
    if (e.kind === 'expense') c.expenseCents += e.amountCents;
    else c.incomeCents += e.amountCents;
  }
  const byCategory = [...categoryMap.values()].sort((a, b) => b.expenseCents + b.plannedCents - (a.expenseCents + a.plannedCents));
  const invoices = entries.filter((e) => e.hasInvoice);

  return {
    budgetItems,
    entries,
    invoices,
    byCategory,
    summary: {
      plannedCents,
      expenseCents,
      incomeCents,
      balanceCents: incomeCents - expenseCents,
      remainingCents: plannedCents - expenseCents,
      paidExpenseCents,
      paidIncomeCents,
      pendingExpenseCents,
      pendingIncomeCents,
      overdueCount: entries.filter((e) => e.isOverdue).length,
      invoiceCount: invoices.length,
      pendingInvoiceCount: invoices.filter((e) => e.paymentStatus === 'pending').length,
      budgetUsagePercent: plannedCents > 0 ? Math.round((expenseCents / plannedCents) * 100) : 0,
    },
  };
}

function checkInvoiceNumber(eventId: number, invoiceNumber: string | null | undefined, exceptId?: number): void {
  if (!invoiceNumber) return;
  const existing = getDb()
    .prepare('SELECT id FROM finance_entries WHERE event_id = ? AND invoice_number = ? AND id <> ?')
    .get(eventId, invoiceNumber, exceptId ?? 0);
  if (existing) throw conflict(`Le numéro de facture « ${invoiceNumber} » existe déjà pour cet événement.`);
}

financeRouter.get('/finance/overview', requirePerm('finance.view'), (req, res) => {
  const user = getRequestUser(req);
  const scope = eventVisibilityScope(user);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT e.id, e.name, e.start_at, e.end_at, e.status, e.archived_at,
        (SELECT COUNT(*) FROM budget_items b WHERE b.event_id = e.id) AS budget_count,
        (SELECT COALESCE(SUM(b.planned_cents), 0) FROM budget_items b WHERE b.event_id = e.id) AS planned_cents,
        (SELECT COALESCE(SUM(f.amount_cents), 0) FROM finance_entries f WHERE f.event_id = e.id AND f.kind = 'expense') AS expense_cents,
        (SELECT COALESCE(SUM(f.amount_cents), 0) FROM finance_entries f WHERE f.event_id = e.id AND f.kind = 'income') AS income_cents,
        (SELECT COALESCE(SUM(f.amount_cents), 0) FROM finance_entries f WHERE f.event_id = e.id AND f.kind = 'expense' AND f.payment_status = 'paid') AS paid_expense_cents,
        (SELECT COUNT(*) FROM finance_entries f WHERE f.event_id = e.id AND f.invoice_number IS NOT NULL) AS invoice_count,
        (SELECT COUNT(*) FROM finance_entries f WHERE f.event_id = e.id AND f.payment_status = 'pending' AND f.due_date IS NOT NULL AND f.due_date < ?) AS overdue_count
       FROM events e WHERE ${scope.sql}
       ORDER BY (e.archived_at IS NOT NULL), e.start_at ASC`,
    )
    .all(todayDate(), ...scope.params) as Record<string, any>[];
  const events = rows.map((r) => ({
    id: r.id,
    name: r.name,
    startAt: r.start_at,
    endAt: r.end_at,
    status: r.status,
    statusLabel: labelFor(EVENT_STATUSES, r.status),
    archivedAt: r.archived_at ?? null,
    budgetCount: Number(r.budget_count),
    plannedCents: Number(r.planned_cents),
    expenseCents: Number(r.expense_cents),
    incomeCents: Number(r.income_cents),
    paidExpenseCents: Number(r.paid_expense_cents),
    balanceCents: Number(r.income_cents) - Number(r.expense_cents),
    remainingCents: Number(r.planned_cents) - Number(r.expense_cents),
    invoiceCount: Number(r.invoice_count),
    overdueCount: Number(r.overdue_count),
  }));
  res.json({
    events,
    totals: {
      plannedCents: events.reduce((s, e) => s + e.plannedCents, 0),
      expenseCents: events.reduce((s, e) => s + e.expenseCents, 0),
      incomeCents: events.reduce((s, e) => s + e.incomeCents, 0),
      balanceCents: events.reduce((s, e) => s + e.balanceCents, 0),
    },
  });
});

financeRouter.get(
  '/events/:id/finance',
  requirePerm('finance.view'),
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const event = assertEventFinanceView(user, eventId);
    res.json({
      event: { id: event.id, name: event.name, archivedAt: event.archived_at ?? null, startAt: event.start_at, endAt: event.end_at },
      ...computeFinance(eventId),
      canManage: hasPerm(user, 'finance.manage'),
    });
  }),
);

financeRouter.post(
  '/events/:id/budget-items',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const event = assertEventFinanceManage(actor, eventId);
    const data = validate(budgetItemSchema, req.body);
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO budget_items (event_id, category, label, planned_cents, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(eventId, data.category, data.label, data.plannedCents, data.notes, now, now);
      const id = Number(result.lastInsertRowid);
      logActivity({
        actorId: actor.id,
        action: 'budget.item_added',
        entityType: 'event',
        entityId: eventId,
        eventId,
        summary: `${actor.firstName} ${actor.lastName} a ajouté ${euros(data.plannedCents)} au budget prévisionnel de « ${event.name} » (${data.category})`,
      });
      return id;
    });
    const id = create();
    const row = db.prepare('SELECT * FROM budget_items WHERE id = ?').get(id) as Record<string, any>;
    res.status(201).json({ item: serializeBudgetItem(row) });
  }),
);

financeRouter.patch(
  '/budget-items/:id',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM budget_items WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Ligne budgétaire introuvable.');
    const event = assertEventFinanceManage(actor, existing.event_id);
    const data = validate(budgetItemUpdateSchema, req.body);
    const update = db.transaction(() => {
      db.prepare('UPDATE budget_items SET category = ?, label = ?, planned_cents = ?, notes = ?, updated_at = ? WHERE id = ?').run(
        data.category ?? existing.category,
        data.label ?? existing.label,
        data.plannedCents ?? existing.planned_cents,
        data.notes ?? existing.notes,
        nowIso(),
        id,
      );
      logActivity({
        actorId: actor.id,
        action: 'budget.item_updated',
        entityType: 'event',
        entityId: existing.event_id,
        eventId: existing.event_id,
        summary: `${actor.firstName} ${actor.lastName} a modifié une ligne du budget de « ${event.name} »`,
      });
    });
    update();
    res.json({ item: serializeBudgetItem(db.prepare('SELECT * FROM budget_items WHERE id = ?').get(id) as Record<string, any>) });
  }),
);

financeRouter.delete(
  '/budget-items/:id',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = db.prepare('SELECT * FROM budget_items WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) throw notFound('Ligne budgétaire introuvable.');
    const event = assertEventFinanceManage(actor, existing.event_id);
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM budget_items WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'budget.item_deleted',
        entityType: 'event',
        entityId: existing.event_id,
        eventId: existing.event_id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé une ligne du budget de « ${event.name} »`,
      });
    });
    remove();
    res.json({ ok: true });
  }),
);

financeRouter.post(
  '/events/:id/entries',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const eventId = parseId(req.params.id);
    const event = assertEventFinanceManage(actor, eventId);
    const data = validate(financeEntryCreateSchema, req.body);
    checkInvoiceNumber(eventId, data.invoiceNumber);
    const db = getDb();
    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare(
          `INSERT INTO finance_entries (event_id, kind, category, label, amount_cents, entry_date, due_date, payment_status, paid_at, payment_method,
             invoice_number, invoice_date, counterparty, notes, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          eventId,
          data.kind,
          data.category,
          data.label,
          data.amountCents,
          data.entryDate,
          data.dueDate ?? null,
          data.paymentStatus,
          data.paymentStatus === 'paid' ? now : null,
          data.paymentMethod ?? null,
          data.invoiceNumber,
          data.invoiceDate ?? null,
          data.counterparty,
          data.notes,
          actor.id,
          now,
          now,
        );
      const id = Number(result.lastInsertRowid);
      const kindLabel = data.kind === 'expense' ? (data.invoiceNumber ? 'la facture' : 'la dépense') : data.invoiceNumber ? 'la facture client' : 'la recette';
      logActivity({
        actorId: actor.id,
        action: data.kind === 'expense' ? 'finance.expense_added' : 'finance.income_added',
        entityType: 'event',
        entityId: eventId,
        eventId,
        summary: `${actor.firstName} ${actor.lastName} a enregistré ${kindLabel} « ${data.label} » de ${euros(data.amountCents)} pour « ${event.name} »`,
      });
      return id;
    });
    const id = create();
    res.status(201).json({ entry: getEntryWithAttachments(id) });
  }),
);

financeRouter.patch(
  '/entries/:id',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = getFinanceEntryRow(id);
    if (!existing) throw notFound('Écriture financière introuvable.');
    const event = assertEventFinanceManage(actor, existing.event_id);
    const data = validate(financeEntryUpdateSchema, req.body);
    const next = {
      kind: data.kind ?? existing.kind,
      category: data.category ?? existing.category,
      label: data.label ?? existing.label,
      amountCents: data.amountCents ?? existing.amount_cents,
      entryDate: data.entryDate ?? existing.entry_date,
      dueDate: data.dueDate !== undefined ? data.dueDate : existing.due_date,
      paymentStatus: data.paymentStatus ?? existing.payment_status,
      paymentMethod: data.paymentMethod !== undefined ? data.paymentMethod : existing.payment_method,
      invoiceNumber: data.invoiceNumber !== undefined ? data.invoiceNumber : existing.invoice_number,
      invoiceDate: data.invoiceDate !== undefined ? data.invoiceDate : existing.invoice_date,
      counterparty: data.counterparty !== undefined ? data.counterparty : existing.counterparty,
      notes: data.notes ?? existing.notes,
    };
    checkInvoiceNumber(existing.event_id, next.invoiceNumber, id);
    let paidAt: string | null = existing.paid_at ?? null;
    if (next.paymentStatus === 'paid' && !paidAt) paidAt = nowIso();
    if (next.paymentStatus !== 'paid') paidAt = null;
    const update = db.transaction(() => {
      db.prepare(
        `UPDATE finance_entries SET kind = ?, category = ?, label = ?, amount_cents = ?, entry_date = ?, due_date = ?, payment_status = ?, paid_at = ?,
           payment_method = ?, invoice_number = ?, invoice_date = ?, counterparty = ?, notes = ?, updated_at = ? WHERE id = ?`,
      ).run(
        next.kind,
        next.category,
        next.label,
        next.amountCents,
        next.entryDate,
        next.dueDate ?? null,
        next.paymentStatus,
        paidAt,
        next.paymentMethod ?? null,
        next.invoiceNumber,
        next.invoiceDate ?? null,
        next.counterparty,
        next.notes,
        nowIso(),
        id,
      );
      const statusChanged = existing.payment_status !== next.paymentStatus;
      const changes: string[] = [];
      if (statusChanged && next.paymentStatus === 'paid') changes.push('marquée payée');
      if (statusChanged && next.paymentStatus === 'pending') changes.push('remise en attente');
      if (data.paymentStatus === undefined) changes.push('modifiée');
      logActivity({
        actorId: actor.id,
        action: 'finance.entry_updated',
        entityType: 'event',
        entityId: existing.event_id,
        eventId: existing.event_id,
        summary: `${actor.firstName} ${actor.lastName} a ${changes.join(' et ') || 'modifié'} l’écriture « ${next.label} » (${euros(next.amountCents)}) de « ${event.name} »`,
      });
    });
    update();
    res.json({ entry: getEntryWithAttachments(id) });
  }),
);

financeRouter.delete(
  '/entries/:id',
  requirePerm('finance.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const existing = getFinanceEntryRow(id);
    if (!existing) throw notFound('Écriture financière introuvable.');
    const event = assertEventFinanceManage(actor, existing.event_id);
    const files = db
      .prepare(
        `SELECT f.id, f.stored_name FROM attachments a JOIN files f ON f.id = a.file_id WHERE a.entity_type = 'finance_entry' AND a.entity_id = ?`,
      )
      .all(id) as { id: number; stored_name: string }[];
    const remove = db.transaction(() => {
      db.prepare("DELETE FROM attachments WHERE entity_type = 'finance_entry' AND entity_id = ?").run(id);
      for (const f of files) db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
      db.prepare('DELETE FROM finance_entries WHERE id = ?').run(id);
      logActivity({
        actorId: actor.id,
        action: 'finance.entry_deleted',
        entityType: 'event',
        entityId: existing.event_id,
        eventId: existing.event_id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé l’écriture « ${existing.label} » (${euros(existing.amount_cents)}) de « ${event.name} »`,
      });
    });
    remove();
    const { uploadsDir } = getConfig();
    for (const f of files) {
      try {
        fs.rmSync(path.join(uploadsDir, f.stored_name), { force: true });
      } catch {
        // ignore
      }
    }
    res.json({ ok: true });
  }),
);

