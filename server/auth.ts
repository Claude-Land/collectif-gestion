import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import { ALL_PERMISSIONS } from '../shared/permissions';
import { getConfig } from './config';
import { getDb } from './db';
import { AppError, forbidden, nowIso, unauthorized } from './utils';

const scryptAsync = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'collectif_sid';

export type AuthUser = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  bio: string | null;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  title: string;
  mustChangePassword: boolean;
  responsibilities: { label: string; isSupport: boolean }[];
  permissions: string[];
};

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
  return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number, req: Request): { token: string; expiresAt: string; sessionId: number } {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  const result = db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      hashToken(token),
      userId,
      expires.toISOString(),
      now.toISOString(),
      req.ip ?? null,
      (req.get('user-agent') ?? '').slice(0, 300),
    );
  return { token, expiresAt: expires.toISOString(), sessionId: Number(result.lastInsertRowid) };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: getConfig().cookieSecure,
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: getConfig().cookieSecure,
    path: '/',
  });
}

export function loadAuthUser(userId: number): AuthUser | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, email, first_name, last_name, phone, bio, status, created_at, last_login_at, title, must_change_password
       FROM users WHERE id = ?`,
    )
    .get(userId) as
    | {
        id: number;
        email: string;
        first_name: string;
        last_name: string;
        phone: string | null;
        bio: string | null;
        status: string;
        created_at: string;
        last_login_at: string | null;
        title: string;
        must_change_password: number;
      }
    | undefined;
  if (!row) return null;
  const responsibilities = db
    .prepare('SELECT label, is_support AS isSupport FROM responsibilities WHERE user_id = ? ORDER BY is_support, position')
    .all(userId) as { label: string; isSupport: number }[];
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    bio: row.bio,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    title: row.title,
    mustChangePassword: !!row.must_change_password,
    responsibilities: responsibilities.map((r) => ({ label: r.label, isSupport: !!r.isSupport })),
    // Choix du collectif : chaque membre actif a tous les droits. Le personnel (mot de passe,
    // e-mail, messages, notifications) est protégé par les routes elles-mêmes.
    permissions: [...ALL_PERMISSIONS],
  };
}

export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== 'string' || token.length < 20) {
    next(unauthorized());
    return;
  }
  const db = getDb();
  const session = db
    .prepare(`SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?`)
    .get(hashToken(token)) as { id: number; user_id: number; expires_at: string } | undefined;
  if (!session) {
    next(unauthorized('Session expirée ou invalide.'));
    return;
  }
  if (session.expires_at < nowIso()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    next(unauthorized('Votre session a expiré. Reconnectez-vous.'));
    return;
  }
  const user = loadAuthUser(session.user_id);
  if (!user || user.status !== 'active') {
    next(forbidden('Ce compte est désactivé.'));
    return;
  }
  req.user = user;
  req.sessionId = session.id;
  next();
}

export function requirePerm(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!req.user.permissions.includes(permission)) {
      next(forbidden());
      return;
    }
    next();
  };
}

export function requireAnyPerm(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!permissions.some((p) => req.user!.permissions.includes(p))) {
      next(forbidden());
      return;
    }
    next();
  };
}

export function getRequestUser(req: Request): AuthUser {
  if (!req.user) throw new AppError(401, 'Authentification requise.');
  return req.user;
}
