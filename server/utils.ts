import type { NextFunction, Request, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { getDb } from './db';

export class AppError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.details = details;
  }
}

export function badRequest(message: string, details?: unknown): AppError {
  return new AppError(400, message, details);
}
export function unauthorized(message = 'Authentification requise.'): AppError {
  return new AppError(401, message);
}
export function forbidden(message = 'Vous n’avez pas les droits nécessaires pour cette action.'): AppError {
  return new AppError(403, message);
}
export function notFound(message = 'Ressource introuvable.'): AppError {
  return new AppError(404, message);
}
export function conflict(message: string, details?: unknown): AppError {
  return new AppError(409, message, details);
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function validate<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const flat = result.error.flatten();
    const fieldErrors: Record<string, string[]> = {};
    for (const [key, messages] of Object.entries(flat.fieldErrors as Record<string, string[] | undefined>)) {
      if (messages && messages.length) fieldErrors[key] = messages as string[];
    }
    if (!Object.keys(fieldErrors).length && flat.formErrors.length) {
      fieldErrors._form = flat.formErrors;
    }
    const first = Object.values(fieldErrors)[0]?.[0] ?? 'Données invalides.';
    throw new AppError(400, first, fieldErrors);
  }
  return result.data;
}

export function parseId(value: unknown, label = 'Identifiant'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${label} invalide.`);
  return n;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isUniqueError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String((error as { code?: string }).code).startsWith('SQLITE_CONSTRAINT')
  );
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export type Mention = { id: number; name: string };

const MENTION_REGEX = /@\[([^\]\n]{1,120})\]\(user:(\d+)\)/g;

export function parseMentionTokens(body: string): { userIds: number[]; cleaned: string } {
  const ids = new Set<number>();
  const cleaned = body.replace(MENTION_REGEX, (_match, _name: string, id: string) => {
    ids.add(Number(id));
    return '';
  });
  return { userIds: [...ids].filter((n) => Number.isInteger(n) && n > 0), cleaned: cleaned.trim() };
}

export function mentionPreview(body: string): string {
  return body
    .replace(MENTION_REGEX, (_m, name: string) => `@${name}`)
    .replace(/\s+/g, ' ')
    .trim();
}

export function excerpt(body: string, max = 160): string {
  const text = mentionPreview(body);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function logActivity(input: {
  actorId: number | null;
  action: string;
  entityType?: string | null;
  entityId?: number | null;
  eventId?: number | null;
  taskId?: number | null;
  summary: string;
  metadata?: unknown;
}): void {
  getDb()
    .prepare(
      `INSERT INTO activity_logs (actor_id, action, entity_type, entity_id, event_id, task_id, summary, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.actorId,
      input.action,
      input.entityType ?? null,
      input.entityId ?? null,
      input.eventId ?? null,
      input.taskId ?? null,
      input.summary,
      input.metadata === undefined ? null : JSON.stringify(input.metadata),
      nowIso(),
    );
}

export function notify(input: {
  userId: number;
  type: string;
  title: string;
  body?: string;
  link?: string;
  aggregateKey?: { type: string; link: string };
}): void {
  const db = getDb();
  if (input.aggregateKey) {
    const existing = db
      .prepare(
        `SELECT id FROM notifications WHERE user_id = ? AND type = ? AND link = ? AND is_read = 0 ORDER BY id DESC LIMIT 1`,
      )
      .get(input.userId, input.aggregateKey.type, input.aggregateKey.link) as { id: number } | undefined;
    if (existing) {
      db.prepare(`UPDATE notifications SET title = ?, body = ?, created_at = ? WHERE id = ?`).run(
        input.title,
        input.body ?? '',
        nowIso(),
        existing.id,
      );
      return;
    }
  }
  db.prepare(
    `INSERT INTO notifications (user_id, type, title, body, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(input.userId, input.type, input.title, input.body ?? '', input.link ?? '', nowIso());
}

export function fullName(user: { first_name?: string; firstName?: string; last_name?: string; lastName?: string }): string {
  const first = user.firstName ?? user.first_name ?? '';
  const last = user.lastName ?? user.last_name ?? '';
  return `${first} ${last}`.trim();
}

export function getActiveUserNames(ids: number[]): Map<number, string> {
  if (!ids.length) return new Map();
  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, first_name, last_name FROM users WHERE id IN (${placeholders}) AND status = 'active'`)
    .all(...ids) as { id: number; first_name: string; last_name: string }[];
  return new Map(rows.map((r) => [r.id, `${r.first_name} ${r.last_name}`]));
}

export function getMentionedUsers(body: string): { id: number; name: string }[] {
  const { userIds } = parseMentionTokens(body);
  const names = getActiveUserNames(userIds);
  return [...names.entries()].map(([id, name]) => ({ id, name }));
}

export function csvEscape(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function isZodError(error: unknown): error is ZodError {
  return error instanceof ZodError;
}
