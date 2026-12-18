import { getDb } from './db';

export function listComments(entityType: 'event' | 'task', entityId: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.entity_type AS entityType, c.entity_id AS entityId, c.body, c.created_at AS createdAt, c.updated_at AS updatedAt,
              u.id AS authorId, u.first_name AS authorFirstName, u.last_name AS authorLastName, u.email AS authorEmail, u.status AS authorStatus
       FROM comments c LEFT JOIN users u ON u.id = c.author_id
       WHERE c.entity_type = ? AND c.entity_id = ? ORDER BY c.created_at ASC, c.id ASC`,
    )
    .all(entityType, entityId) as Record<string, any>[];
  const mentionRows = db
    .prepare(
      `SELECT cm.comment_id AS commentId, u.id, u.first_name AS firstName, u.last_name AS lastName
       FROM comment_mentions cm JOIN comments c ON c.id = cm.comment_id JOIN users u ON u.id = cm.user_id
       WHERE c.entity_type = ? AND c.entity_id = ?`,
    )
    .all(entityType, entityId) as { commentId: number; id: number; firstName: string; lastName: string }[];
  const mentions = new Map<number, { id: number; firstName: string; lastName: string }[]>();
  for (const m of mentionRows) {
    const list = mentions.get(m.commentId) ?? [];
    list.push({ id: m.id, firstName: m.firstName, lastName: m.lastName });
    mentions.set(m.commentId, list);
  }
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    body: r.body,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    author: r.authorId
      ? { id: r.authorId, firstName: r.authorFirstName, lastName: r.authorLastName, email: r.authorEmail, status: r.authorStatus }
      : null,
    mentions: mentions.get(r.id) ?? [],
  }));
}

export function listAttachments(entityType: 'event' | 'task' | 'finance_entry', entityId: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.id, a.entity_type AS entityType, a.entity_id AS entityId, a.created_at AS createdAt,
              f.id AS fileId, f.original_name AS originalName, f.mime_type AS mimeType, f.size,
              u.id AS uploaderId, u.first_name AS uploaderFirstName, u.last_name AS uploaderLastName
       FROM attachments a JOIN files f ON f.id = a.file_id LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.created_at DESC, a.id DESC`,
    )
    .all(entityType, entityId) as Record<string, any>[];
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    entityId: r.entityId,
    createdAt: r.createdAt,
    file: {
      id: r.fileId,
      originalName: r.originalName,
      mimeType: r.mimeType,
      size: r.size,
      url: `/api/files/${r.fileId}/download`,
    },
    uploadedBy: r.uploaderId ? { id: r.uploaderId, firstName: r.uploaderFirstName, lastName: r.uploaderLastName } : null,
  }));
}

export function listTaskActivities(taskId: number, limit = 40) {
  return getDb()
    .prepare(
      `SELECT a.id, a.action, a.summary, a.created_at AS createdAt,
              u.id AS actorId, u.first_name AS actorFirstName, u.last_name AS actorLastName
       FROM activity_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.task_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    )
    .all(taskId, limit)
    .map((r: any) => ({
      id: r.id,
      action: r.action,
      summary: r.summary,
      createdAt: r.createdAt,
      actor: r.actorId ? { id: r.actorId, firstName: r.actorFirstName, lastName: r.actorLastName } : null,
    }));
}
