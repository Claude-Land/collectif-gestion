import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import {
  canEditEvent,
  canEditTask,
  canViewEvent,
  canViewTask,
  getFinanceEntryRow,
  getTaskRow,
  hasPerm,
} from '../access';
import { getConfig } from '../config';
import { getDb } from '../db';
import { listAttachments } from '../content';
import {
  asyncHandler,
  badRequest,
  forbidden,
  logActivity,
  notFound,
  nowIso,
  parseId,
  validate,
} from '../utils';
import { attachmentQuerySchema, libraryMetaSchema, libraryUpdateSchema } from '../../shared/schemas';

export const attachmentsRouter = Router();
export const filesRouter = Router();
export const libraryRouter = Router();
attachmentsRouter.use(authMiddleware);
filesRouter.use(authMiddleware);
libraryRouter.use(authMiddleware);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: getConfig().maxUploadBytes, files: 1 },
});

function sanitizeOriginalName(name: string): string {
  const base = path.basename(name || 'fichier').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
  const trimmed = base.slice(0, 180);
  return trimmed || 'fichier';
}

function storeFile(file: Express.Multer.File, uploaderId: number, originalName?: string): { id: number; storedName: string } {
  const config = getConfig();
  const name = sanitizeOriginalName(originalName ?? file.originalname);
  const extMatch = /\.[A-Za-z0-9]{1,10}$/.exec(path.extname(name));
  const ext = extMatch ? extMatch[0].toLowerCase() : '';
  const storedName = `${crypto.randomUUID()}${ext}`;
  const absolute = path.join(config.uploadsDir, storedName);
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.writeFileSync(absolute, file.buffer, { flag: 'wx' });
  const db = getDb();
  try {
    const result = db
      .prepare('INSERT INTO files (original_name, stored_name, mime_type, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, storedName, (file.mimetype || 'application/octet-stream').slice(0, 120), file.size, uploaderId, nowIso());
    return { id: Number(result.lastInsertRowid), storedName };
  } catch (error) {
    try {
      fs.rmSync(absolute, { force: true });
    } catch {
      // ignore
    }
    throw error;
  }
}

function removeStoredFiles(storedNames: string[]): void {
  const { uploadsDir } = getConfig();
  for (const name of storedNames) {
    try {
      fs.rmSync(path.join(uploadsDir, name), { force: true });
    } catch {
      // ignore
    }
  }
}

type EntityContext = { eventId: number | null; taskId: number | null; label: string };

function resolveEntity(
  user: { id: number; permissions: string[] },
  entityType: 'event' | 'task' | 'finance_entry',
  entityId: number,
  mode: 'view' | 'manage',
): EntityContext {
  if (entityType === 'event') {
    if (!canViewEvent(user as any, entityId)) throw notFound('Événement introuvable.');
    if (mode === 'manage' && !canEditEvent(user as any, entityId)) throw forbidden();
    const event = getDb().prepare('SELECT name FROM events WHERE id = ?').get(entityId) as { name: string };
    return { eventId: entityId, taskId: null, label: `l’événement « ${event.name} »` };
  }
  if (entityType === 'task') {
    if (!canViewTask(user as any, entityId)) throw notFound('Tâche introuvable.');
    if (mode === 'manage' && !canEditTask(user as any, entityId)) throw forbidden();
    const task = getTaskRow(entityId);
    if (!task) throw notFound('Tâche introuvable.');
    return { eventId: task.event_id ?? null, taskId: entityId, label: `la tâche « ${task.title} »` };
  }
  const entry = getFinanceEntryRow(entityId);
  if (!entry || !canViewEvent(user as any, entry.event_id) || !hasPerm(user as any, 'finance.view')) {
    throw notFound('Écriture financière introuvable.');
  }
  if (mode === 'manage' && !hasPerm(user as any, 'finance.manage')) throw forbidden();
  const event = getDb().prepare('SELECT name FROM events WHERE id = ?').get(entry.event_id) as { name: string };
  return { eventId: entry.event_id, taskId: null, label: `l’écriture « ${entry.label} » de « ${event.name} »` };
}

attachmentsRouter.get('/', (req, res) => {
  const user = getRequestUser(req);
  const query = validate(attachmentQuerySchema, req.query);
  resolveEntity(user, query.entityType, query.entityId, 'view');
  res.json({ attachments: listAttachments(query.entityType, query.entityId) });
});

attachmentsRouter.post(
  '/',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const parsed = validate(attachmentQuerySchema, req.body);
    const ctx = resolveEntity(actor, parsed.entityType, parsed.entityId, 'manage');
    if (!req.file) throw badRequest('Sélectionnez un fichier à joindre.');
    if (req.file.size === 0) throw badRequest('Le fichier est vide.');
    const stored = storeFile(req.file, actor.id);
    const db = getDb();
    try {
      const add = db.transaction(() => {
        db.prepare('INSERT INTO attachments (entity_type, entity_id, file_id, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
          parsed.entityType,
          parsed.entityId,
          stored.id,
          actor.id,
          nowIso(),
        );
        logActivity({
          actorId: actor.id,
          action: 'attachment.added',
          entityType: parsed.entityType,
          entityId: parsed.entityId,
          eventId: ctx.eventId,
          taskId: ctx.taskId,
          summary: `${actor.firstName} ${actor.lastName} a ajouté le fichier « ${sanitizeOriginalName(req.file!.originalname)} » à ${ctx.label}`,
        });
      });
      add();
    } catch (error) {
      db.prepare('DELETE FROM files WHERE id = ?').run(stored.id);
      removeStoredFiles([stored.storedName]);
      throw error;
    }
    res.status(201).json({ attachments: listAttachments(parsed.entityType, parsed.entityId) });
  }),
);

attachmentsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const db = getDb();
    const attachment = db
      .prepare(
        `SELECT a.*, f.stored_name, f.original_name FROM attachments a JOIN files f ON f.id = a.file_id WHERE a.id = ?`,
      )
      .get(id) as Record<string, any> | undefined;
    if (!attachment) throw notFound('Pièce jointe introuvable.');
    const ctx = resolveEntity(actor, attachment.entity_type, attachment.entity_id, 'manage');
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
      db.prepare('DELETE FROM files WHERE id = ?').run(attachment.file_id);
      logActivity({
        actorId: actor.id,
        action: 'attachment.deleted',
        entityType: attachment.entity_type,
        entityId: attachment.entity_id,
        eventId: ctx.eventId,
        taskId: ctx.taskId,
        summary: `${actor.firstName} ${actor.lastName} a supprimé le fichier « ${attachment.original_name} » de ${ctx.label}`,
      });
    });
    remove();
    removeStoredFiles([attachment.stored_name]);
    res.json({ attachments: listAttachments(attachment.entity_type, attachment.entity_id) });
  }),
);

function sendStoredFile(res: any, storedName: string, originalName: string, mimeType: string): void {
  const { uploadsDir } = getConfig();
  const absolute = path.join(uploadsDir, storedName);
  if (!fs.existsSync(absolute)) throw notFound('Le fichier est introuvable sur le stockage.');
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(sanitizeOriginalName(originalName))}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(absolute);
}

filesRouter.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const fileId = parseId(req.params.id);
    const db = getDb();
    const file = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as Record<string, any> | undefined;
    if (!file) throw notFound('Fichier introuvable.');
    const attachments = db.prepare('SELECT entity_type, entity_id FROM attachments WHERE file_id = ?').all(fileId) as {
      entity_type: 'event' | 'task' | 'finance_entry';
      entity_id: number;
    }[];
    let allowed = false;
    for (const att of attachments) {
      try {
        resolveEntity(user, att.entity_type, att.entity_id, 'view');
        allowed = true;
        break;
      } catch {
        // essayer la pièce jointe suivante
      }
    }
    if (!allowed) throw notFound('Fichier introuvable.');
    sendStoredFile(res, file.stored_name, file.original_name, file.mime_type);
  }),
);

// ------------------------------ Bibliothèque de documents ------------------------------

function serializeLibraryDoc(row: Record<string, any>) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    file: {
      id: row.file_id,
      originalName: row.original_name,
      mimeType: row.mime_type,
      size: row.size,
      url: `/api/library/${row.id}/download`,
    },
    uploadedBy: row.uploaded_by
      ? { id: row.uploaded_by, firstName: row.uploader_first_name, lastName: row.uploader_last_name }
      : null,
  };
}

function getLibraryDoc(id: number) {
  return getDb()
    .prepare(
      `SELECT d.*, f.original_name, f.mime_type, f.size, f.stored_name, f.uploaded_by,
              u.first_name AS uploader_first_name, u.last_name AS uploader_last_name
       FROM library_documents d JOIN files f ON f.id = d.file_id LEFT JOIN users u ON u.id = f.uploaded_by
       WHERE d.id = ?`,
    )
    .get(id) as Record<string, any> | undefined;
}

libraryRouter.get('/', requirePerm('resources.view'), (req, res) => {
  const user = getRequestUser(req);
  const rows = getDb()
    .prepare(
      `SELECT d.*, f.original_name, f.mime_type, f.size, f.uploaded_by,
              u.first_name AS uploader_first_name, u.last_name AS uploader_last_name
       FROM library_documents d JOIN files f ON f.id = d.file_id LEFT JOIN users u ON u.id = f.uploaded_by
       ORDER BY d.created_at DESC, d.id DESC`,
    )
    .all() as Record<string, any>[];
  res.json({ documents: rows.map(serializeLibraryDoc), canManage: hasPerm(user, 'resources.manage') });
});

libraryRouter.post(
  '/',
  requirePerm('resources.manage'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const meta = validate(libraryMetaSchema, req.body);
    if (!req.file) throw badRequest('Sélectionnez un fichier à ajouter.');
    if (req.file.size === 0) throw badRequest('Le fichier est vide.');
    const stored = storeFile(req.file, actor.id);
    const db = getDb();
    let docId: number;
    try {
      const add = db.transaction(() => {
        const now = nowIso();
        const result = db
          .prepare('INSERT INTO library_documents (title, description, category, file_id, uploaded_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(meta.title, meta.description, meta.category, stored.id, actor.id, now, now);
        docId = Number(result.lastInsertRowid);
        logActivity({
          actorId: actor.id,
          action: 'library.added',
          entityType: 'library_document',
          entityId: docId,
          summary: `${actor.firstName} ${actor.lastName} a ajouté « ${meta.title} » aux documents partagés`,
        });
      });
      add();
    } catch (error) {
      db.prepare('DELETE FROM files WHERE id = ?').run(stored.id);
      removeStoredFiles([stored.storedName]);
      throw error;
    }
    res.status(201).json({ document: serializeLibraryDoc(getLibraryDoc(docId!)!) });
  }),
);

libraryRouter.patch(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getLibraryDoc(id);
    if (!existing) throw notFound('Document introuvable.');
    const data = validate(libraryUpdateSchema, req.body);
    getDb()
      .prepare('UPDATE library_documents SET title = ?, description = ?, category = ?, updated_at = ? WHERE id = ?')
      .run(data.title ?? existing.title, data.description ?? existing.description, data.category ?? existing.category, nowIso(), id);
    logActivity({
      actorId: actor.id,
      action: 'library.updated',
      entityType: 'library_document',
      entityId: id,
      summary: `${actor.firstName} ${actor.lastName} a modifié le document « ${data.title ?? existing.title} »`,
    });
    res.json({ document: serializeLibraryDoc(getLibraryDoc(id)!) });
  }),
);

libraryRouter.delete(
  '/:id',
  requirePerm('resources.manage'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    const existing = getLibraryDoc(id);
    if (!existing) throw notFound('Document introuvable.');
    const db = getDb();
    const remove = db.transaction(() => {
      db.prepare('DELETE FROM library_documents WHERE id = ?').run(id);
      db.prepare('DELETE FROM files WHERE id = ?').run(existing.file_id);
      logActivity({
        actorId: actor.id,
        action: 'library.deleted',
        entityType: 'library_document',
        entityId: id,
        summary: `${actor.firstName} ${actor.lastName} a supprimé le document « ${existing.title} »`,
      });
    });
    remove();
    removeStoredFiles([existing.stored_name]);
    res.json({ ok: true });
  }),
);

libraryRouter.get(
  '/:id/download',
  requirePerm('resources.view'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const doc = getLibraryDoc(id);
    if (!doc) throw notFound('Document introuvable.');
    sendStoredFile(res, doc.stored_name, doc.original_name, doc.mime_type);
  }),
);

