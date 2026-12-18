import express, { type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config';
import { AppError, notFound } from './utils';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { networkRouter, eventFichesRouter } from './routes/network';
import { ideasRouter, meetingsRouter, publicationsRouter } from './routes/hub';
import { eventsRouter, phasesRouter } from './routes/events';
import { subtasksRouter, taskStatusesRouter, tasksRouter } from './routes/tasks';
import { commentsRouter } from './routes/comments';
import { announcementsRouter, notificationsRouter } from './routes/notifications';
import { messagesRouter } from './routes/messages';
import { attachmentsRouter, filesRouter, libraryRouter } from './routes/files';
import { reservationsRouter, resourcesRouter } from './routes/resources';
import { financeRouter } from './routes/finance';
import { dashboardRouter } from './routes/dashboard';
import { adminRouter } from './routes/admin';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'collectif-gestion', time: new Date().toISOString() });
  });

  // Protection CSRF : les mutations doivent porter un en-tête personnalisé, impossible à envoyer
  // depuis un formulaire tiers, en complément du cookie SameSite=Lax.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (MUTATING_METHODS.has(req.method) && req.get('x-requested-with') !== 'collectif-app') {
      res.status(403).json({ error: 'Requête refusée : en-tête de sécurité manquant.' });
      return;
    }
    next();
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/network', networkRouter);
  app.use('/api/event-fiches', eventFichesRouter);
  app.use('/api/ideas', ideasRouter);
  app.use('/api/meetings', meetingsRouter);
  app.use('/api/publications', publicationsRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/phases', phasesRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/task-statuses', taskStatusesRouter);
  app.use('/api/subtasks', subtasksRouter);
  app.use('/api/comments', commentsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/announcements', announcementsRouter);
  app.use('/api', messagesRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/files', filesRouter);
  app.use('/api/library', libraryRouter);
  app.use('/api/resources', resourcesRouter);
  app.use('/api/reservations', reservationsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api', financeRouter);
  app.use('/api', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  // Interface compilée (production) ou message de développement.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(process.cwd(), 'dist/client'), path.resolve(here, '../client'), path.resolve(here, '../../dist/client')];
  const clientDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
  if (clientDir) {
    app.use(
      '/assets',
      express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: true }),
    );
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next(notFound('Route API introuvable.'));
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        app: 'collectif-gestion',
        message: 'Interface non compilée. Lancez « npm run build » puis « npm start », ou « npm run dev » avec Vite sur le port 5173.',
      });
    });
  }

  // Gestion centralisée des erreurs.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.message, ...(err.details !== undefined ? { details: err.details } : {}) });
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxMb = Math.round(getConfig().maxUploadBytes / (1024 * 1024));
        res.status(413).json({ error: `Fichier trop volumineux (limite : ${maxMb} Mo).` });
      } else {
        res.status(400).json({ error: 'Téléversement invalide.' });
      }
      return;
    }
    if (typeof err === 'object' && err !== null && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Le corps de la requête n’est pas un JSON valide.' });
      return;
    }
    if (typeof err === 'object' && err !== null && 'code' in err) {
      const code = String((err as { code?: string }).code);
      if (code.startsWith('SQLITE_CONSTRAINT')) {
        res.status(409).json({ error: 'Opération impossible : conflit avec des données existantes.' });
        return;
      }
    }
    console.error(`[ERREUR] ${req.method} ${req.originalUrl}`, err);
    res.status(500).json({ error: 'Une erreur interne est survenue. Réessayez ou contactez un administrateur.' });
  });

  return app;
}
