import { Router } from 'express';
import { authMiddleware, getRequestUser, requirePerm } from '../auth';
import { getDb } from '../db';
import {
  asyncHandler,
  badRequest,
  excerpt,
  logActivity,
  notFound,
  notify,
  nowIso,
  parseId,
  parseMentionTokens,
  validate,
} from '../utils';
import { conversationSchema, messageSchema } from '../../shared/schemas';

export const messagesRouter = Router();
messagesRouter.use(authMiddleware);

type MemberInfo = { id: number; firstName: string; lastName: string; email: string; status: string };

function getMembers(conversationId: number): MemberInfo[] {
  return getDb()
    .prepare(
      `SELECT u.id, u.first_name AS firstName, u.last_name AS lastName, u.email, u.status
       FROM conversation_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? ORDER BY u.first_name COLLATE NOCASE, u.last_name COLLATE NOCASE`,
    )
    .all(conversationId) as MemberInfo[];
}

function assertMembership(conversationId: number, userId: number): void {
  const row = getDb()
    .prepare('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
    .get(conversationId, userId);
  if (!row) throw notFound('Conversation introuvable.');
}

function unreadCount(conversationId: number, userId: number): number {
  return (
    getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
         WHERE m.conversation_id = ? AND (m.sender_id IS NULL OR m.sender_id <> ?) AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)`,
      )
      .get(userId, conversationId, userId) as { c: number }
  ).c;
}

function summarizeConversation(row: Record<string, any>, viewerId: number) {
  const db = getDb();
  const members = getMembers(row.id);
  const others = members.filter((m) => m.id !== viewerId);
  const lastMessage = db
    .prepare(
      `SELECT m.id, m.body, m.created_at AS createdAt, m.sender_id AS senderId, u.first_name AS senderFirstName, u.last_name AS senderLastName
       FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    )
    .get(row.id) as Record<string, any> | undefined;
  let title: string;
  if (row.is_group) {
    title = row.title || others.map((m) => `${m.firstName} ${m.lastName}`).join(', ') || 'Groupe';
  } else {
    title = others[0] ? `${others[0].firstName} ${others[0].lastName}` : 'Conversation';
  }
  return {
    id: row.id,
    title,
    isGroup: !!row.is_group,
    members,
    others,
    lastMessage: lastMessage
      ? {
          id: lastMessage.id,
          preview: excerpt(lastMessage.body, 120),
          createdAt: lastMessage.createdAt,
          senderId: lastMessage.senderId,
          senderName: lastMessage.senderId ? `${lastMessage.senderFirstName} ${lastMessage.senderLastName}` : 'Membre supprimé',
        }
      : null,
    lastMessageAt: lastMessage?.createdAt ?? row.updated_at ?? row.created_at,
    unreadCount: unreadCount(row.id, viewerId),
  };
}

messagesRouter.get('/conversations', requirePerm('messages.use'), (req, res) => {
  const user = getRequestUser(req);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.* FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id
       WHERE cm.user_id = ? ORDER BY c.updated_at DESC, c.id DESC`,
    )
    .all(user.id) as Record<string, any>[];
  const conversations = rows.map((r) => summarizeConversation(r, user.id)).sort((a, b) =>
    String(b.lastMessageAt).localeCompare(String(a.lastMessageAt)),
  );
  res.json({
    conversations,
    totalUnread: conversations.reduce((sum, c) => sum + c.unreadCount, 0),
  });
});

messagesRouter.post(
  '/conversations',
  requirePerm('messages.use'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const data = validate(conversationSchema, req.body);
    const db = getDb();
    const otherIds = [...new Set(data.userIds)].filter((id) => id !== actor.id);
    if (!otherIds.length) throw badRequest('Sélectionnez au moins un autre membre.');
    const placeholders = otherIds.map(() => '?').join(',');
    const activeUsers = db
      .prepare(`SELECT id, first_name, last_name FROM users WHERE status = 'active' AND id IN (${placeholders})`)
      .all(...otherIds) as { id: number; first_name: string; last_name: string }[];
    if (activeUsers.length !== otherIds.length) throw badRequest('Un des membres sélectionnés est introuvable ou désactivé.');

    const cleanTitle = data.title?.trim() || null;
    const isGroup = otherIds.length > 1 || !!cleanTitle;
    const directKey = isGroup ? null : [actor.id, ...otherIds].sort((a, b) => a - b).join(':');

    if (directKey) {
      const existing = db.prepare('SELECT id FROM conversations WHERE direct_key = ?').get(directKey) as { id: number } | undefined;
      if (existing) {
        res.json({ conversationId: existing.id, created: false });
        return;
      }
    }

    const create = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO conversations (title, is_group, direct_key, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(cleanTitle, isGroup ? 1 : 0, directKey, actor.id, now, now);
      const conversationId = Number(result.lastInsertRowid);
      const insertMember = db.prepare(
        'INSERT INTO conversation_members (conversation_id, user_id, last_read_at, joined_at) VALUES (?, ?, ?, ?)',
      );
      for (const uid of [actor.id, ...otherIds]) {
        insertMember.run(conversationId, uid, uid === actor.id ? now : null, now);
      }
      if (isGroup) {
        logActivity({
          actorId: actor.id,
          action: 'conversation.created',
          entityType: 'conversation',
          entityId: conversationId,
          summary: `${actor.firstName} ${actor.lastName} a créé la conversation de groupe « ${cleanTitle ?? activeUsers.map((u) => `${u.first_name} ${u.last_name}`).join(', ')} »`,
        });
      }
      return conversationId;
    });
    const conversationId = create();
    res.status(201).json({ conversationId, created: true });
  }),
);

function serializeMessages(conversationId: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT m.id, m.body, m.created_at AS createdAt, m.updated_at AS updatedAt,
              u.id AS senderId, u.first_name AS senderFirstName, u.last_name AS senderLastName, u.email AS senderEmail, u.status AS senderStatus
       FROM messages m LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ? ORDER BY m.created_at ASC, m.id ASC LIMIT 500`,
    )
    .all(conversationId) as Record<string, any>[];
  const mentionRows = db
    .prepare(
      `SELECT mm.message_id AS messageId, u.id, u.first_name AS firstName, u.last_name AS lastName
       FROM message_mentions mm JOIN messages m ON m.id = mm.message_id JOIN users u ON u.id = mm.user_id
       WHERE m.conversation_id = ?`,
    )
    .all(conversationId) as { messageId: number; id: number; firstName: string; lastName: string }[];
  const mentionMap = new Map<number, { id: number; firstName: string; lastName: string }[]>();
  for (const m of mentionRows) {
    const list = mentionMap.get(m.messageId) ?? [];
    list.push({ id: m.id, firstName: m.firstName, lastName: m.lastName });
    mentionMap.set(m.messageId, list);
  }
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    sender: r.senderId
      ? { id: r.senderId, firstName: r.senderFirstName, lastName: r.senderLastName, email: r.senderEmail, status: r.senderStatus }
      : null,
    mentions: mentionMap.get(r.id) ?? [],
  }));
}

messagesRouter.get(
  '/conversations/:id',
  requirePerm('messages.use'),
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const id = parseId(req.params.id);
    assertMembership(id, user.id);
    const db = getDb();
    const row = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Record<string, any>;
    const summary = summarizeConversation(row, user.id);
    const messages = serializeMessages(id);
    const now = nowIso();
    db.prepare('UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?').run(now, id, user.id);
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND type IN ('message', 'mention') AND link = ?`).run(
      user.id,
      `/messagerie?c=${id}`,
    );
    res.json({ conversation: { ...summary, unreadCount: 0 }, messages });
  }),
);

messagesRouter.post(
  '/conversations/:id/messages',
  requirePerm('messages.use'),
  asyncHandler(async (req, res) => {
    const actor = getRequestUser(req);
    const id = parseId(req.params.id);
    assertMembership(id, actor.id);
    const data = validate(messageSchema, req.body);
    const db = getDb();
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Record<string, any>;
    if (!conv) throw notFound('Conversation introuvable.');
    const members = getMembers(id);
    const { userIds } = parseMentionTokens(data.body);
    const memberIds = new Set(members.map((m) => m.id));
    const mentionedIds = userIds.filter((uid) => memberIds.has(uid));
    for (const uid of mentionedIds) {
      if (!memberIds.has(uid)) throw badRequest('Mention invalide.');
    }
    const send = db.transaction(() => {
      const now = nowIso();
      const result = db
        .prepare('INSERT INTO messages (conversation_id, sender_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, actor.id, data.body, now, now);
      const messageId = Number(result.lastInsertRowid);
      const insertMention = db.prepare('INSERT OR IGNORE INTO message_mentions (message_id, user_id) VALUES (?, ?)');
      for (const uid of mentionedIds) insertMention.run(messageId, uid);
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
      db.prepare('UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?').run(now, id, actor.id);
      const preview = excerpt(data.body, 160);
      const link = `/messagerie?c=${id}`;
      const mentionedSet = new Set(mentionedIds);
      for (const member of members) {
        if (member.id === actor.id || member.status !== 'active') continue;
        if (mentionedSet.has(member.id)) {
          notify({
            userId: member.id,
            type: 'mention',
            title: `${actor.firstName} ${actor.lastName} vous a mentionné`,
            body: preview,
            link,
          });
        } else {
          notify({
            userId: member.id,
            type: 'message',
            title: conv.is_group
              ? `Nouveau message dans « ${conv.title || 'Groupe'} »`
              : `Nouveau message de ${actor.firstName} ${actor.lastName}`,
            body: preview,
            link,
            aggregateKey: { type: 'message', link },
          });
        }
      }
      return messageId;
    });
    send();
    res.status(201).json({ messages: serializeMessages(id) });
  }),
);

