import { createHash } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  SESSION_COOKIE,
  authMiddleware,
  clearSessionCookie,
  createSession,
  getRequestUser,
  hashPassword,
  loadAuthUser,
  setSessionCookie,
  verifyPassword,
} from '../auth';
import { getConfig } from '../config';
import { getDb } from '../db';
import {
  AppError,
  asyncHandler,
  badRequest,
  logActivity,
  nowIso,
  unauthorized,
  validate,
} from '../utils';
import {
  changePasswordSchema,
  loginSchema,
  passwordSchema,
  profileUpdateSchema,
} from '../../shared/schemas';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' },
});

const DEMO_ACCOUNTS = [
  { label: 'Administration', name: 'Camille Laurent', email: 'admin@collectif.test', password: 'Admin123!', role: 'Administrateur' },
  { label: 'Responsable', name: 'Sofia Benali', email: 'responsable@collectif.test', password: 'Demo123!', role: 'Responsable' },
  { label: 'Membre', name: 'Thomas Moreau', email: 'membre@collectif.test', password: 'Demo123!', role: 'Membre' },
  { label: 'Collaboratrice externe', name: 'Inès Roux', email: 'externe@collectif.test', password: 'Demo123!', role: 'Collaborateur externe' },
];

authRouter.get('/demo-accounts', (_req, res) => {
  res.json({ enabled: getConfig().demoMode, accounts: getConfig().demoMode ? DEMO_ACCOUNTS : [] });
});

authRouter.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const data = validate(loginSchema, req.body);
    const db = getDb();
    const email = data.email.toLowerCase();
    const row = db
      .prepare(`SELECT id, password_hash, status FROM users WHERE email = ? COLLATE NOCASE`)
      .get(email) as { id: number; password_hash: string; status: string } | undefined;
    if (!row) {
      // Comparaison factice pour limiter les écarts de temps de réponse.
      await verifyPassword(data.password, 'scrypt$00$00');
      throw unauthorized('E-mail ou mot de passe incorrect.');
    }
    const valid = await verifyPassword(data.password, row.password_hash);
    if (!valid) throw unauthorized('E-mail ou mot de passe incorrect.');
    if (row.status !== 'active') {
      throw new AppError(403, 'Ce compte est désactivé. Contactez un administrateur.');
    }
    const now = nowIso();
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
    const session = createSession(row.id, req);
    setSessionCookie(res, session.token);
    res.json({ user: loadAuthUser(row.id) });
  }),
);

authRouter.post('/logout', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === 'string' && token.length > 10) {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', authMiddleware, (req, res) => {
  const user = getRequestUser(req);
  res.json({ user });
});

authRouter.patch(
  '/profile',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const data = validate(profileUpdateSchema, req.body);
    getDb()
      .prepare('UPDATE users SET first_name = ?, last_name = ?, phone = ?, bio = ?, updated_at = ? WHERE id = ?')
      .run(data.firstName, data.lastName, data.phone, data.bio, nowIso(), user.id);
    logActivity({
      actorId: user.id,
      action: 'profile.updated',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.firstName} ${user.lastName} a mis à jour son profil`,
    });
    res.json({ user: loadAuthUser(user.id) });
  }),
);

authRouter.post(
  '/change-password',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const user = getRequestUser(req);
    const data = validate(changePasswordSchema, req.body);
    const db = getDb();
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
    const ok = await verifyPassword(data.currentPassword, row.password_hash);
    if (!ok) throw badRequest('Le mot de passe actuel est incorrect.');
    if (data.currentPassword === data.newPassword) {
      throw badRequest('Le nouveau mot de passe doit être différent de l’actuel.');
    }
    const hash = await hashPassword(data.newPassword);
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, nowIso(), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, req.sessionId ?? 0);
    logActivity({
      actorId: user.id,
      action: 'user.password_changed',
      entityType: 'user',
      entityId: user.id,
      summary: `${user.firstName} ${user.lastName} a changé son mot de passe`,
    });
    res.json({ ok: true });
  }),
);

// Export utile pour les tests et le script de seed.
export { passwordSchema };
export const _z = z;
