import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import express, { type Application, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env, isAllowedOrigin, isProduction } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/database.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { generalLimiter } from './middlewares/rateLimiter.js';
import { ForbiddenOriginError } from './common/errors/AppError.js';

// ─── Route Imports ────────────────────────────────────
import authRoutes from './modules/auth/auth.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import beneficiariesRoutes from './modules/beneficiaries/beneficiaries.routes.js';
import requestsRoutes from './modules/requests/requests.routes.js';
import documentsRoutes from './modules/documents/documents.routes.js';
import appointmentsRoutes from './modules/appointments/appointments.routes.js';
import remindersRoutes from './modules/reminders/reminders.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import advisorRoutes from './modules/advisor/advisor.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import providersRoutes from './modules/providers/providers.routes.js';

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF / cross-site request defence for state-changing requests.
 *
 * The API authenticates with a Bearer header (not sent automatically by browsers), and the only
 * cookie (refresh token) is SameSite=Strict, so this is a second layer:
 *  - if the browser says the request is cross-site (Sec-Fetch-Site) → reject
 *  - if an Origin header is present it must be one of our allowed origins → otherwise reject
 * Clients that send neither header (curl, server-to-server, tests) are not browsers, so CSRF doesn't apply.
 */
function rejectCrossSiteWrites(req: Request, _res: Response, next: NextFunction): void {
  if (!UNSAFE_METHODS.has(req.method)) return next();

  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite === 'cross-site') return next(new ForbiddenOriginError());

  const origin = req.get('origin');
  if (origin && !isAllowedOrigin(origin)) {
    logger.warn({ origin, path: req.path }, 'Blocked write from disallowed origin');
    return next(new ForbiddenOriginError());
  }
  next();
}

export function createApp(): Application {
  const app = express();

  // Behind Nginx / a load balancer: trust exactly N hops so req.ip can't be spoofed via X-Forwarded-For
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('query parser', 'simple');

  // ── Request id (for tracing; never trust an unsafe client-provided value) ──
  app.use((req, res, next) => {
    const incoming = req.get('x-request-id');
    const id = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-ID', id);
    (req as Request & { id?: string }).id = id;
    next();
  });

  // ── Security headers (this is a JSON API: it never needs to load anything) ──
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'no-referrer' },
      strictTransportSecurity: isProduction
        ? { maxAge: 63072000, includeSubDomains: true, preload: true }
        : false,
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });

  // ── CORS (a disallowed origin simply gets no CORS headers; it never becomes a 500) ──
  app.use(
    cors({
      origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) =>
        callback(null, !origin || isAllowedOrigin(origin)),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
      exposedHeaders: ['X-Request-ID', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'Retry-After'],
      maxAge: 7200,
    }),
  );
  app.use(rejectCrossSiteWrites);

  // ── Request parsing: small JSON bodies only (uploads go straight to object storage) ──
  app.use(express.json({ limit: '100kb', strict: true }));
  app.use(cookieParser());

  // ── HTTP request logging (path only — query strings can carry tokens; secrets redacted) ──
  app.use(
    pinoHttp({
      logger,
      genReqId: (req: IncomingMessage) => (req as IncomingMessage & { id?: string }).id ?? randomUUID(),
      autoLogging: { ignore: (req: IncomingMessage) => req.url === '/health' || req.url === '/ready' },
      serializers: {
        req: (req: { id: string; method: string; url: string; remoteAddress?: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url.split('?')[0],
          ip: req.remoteAddress,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      customSuccessMessage: (req: IncomingMessage, res: ServerResponse) =>
        `${req.method ?? ''} ${(req.url ?? '').split('?')[0] ?? ''} → ${res.statusCode}`,
    }),
  );

  // ── Health endpoints: deliberately minimal, no environment / version / service details ──
  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok' });
  });

  app.get('/ready', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'not ready' });
    }
  });

  // ── API ──────────────────────────────────────────────
  const apiPrefix = env.API_PREFIX;

  // API responses carry personal / health data: never cache them anywhere
  app.use(apiPrefix, (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.use(apiPrefix, generalLimiter);

  app.use(`${apiPrefix}/auth`, authRoutes);
  app.use(`${apiPrefix}/users`, usersRoutes);
  app.use(`${apiPrefix}/beneficiaries`, beneficiariesRoutes);
  app.use(`${apiPrefix}/requests`, requestsRoutes);
  app.use(`${apiPrefix}/documents`, documentsRoutes);
  app.use(`${apiPrefix}/appointments`, appointmentsRoutes);
  app.use(`${apiPrefix}/reminders`, remindersRoutes);
  app.use(`${apiPrefix}/notifications`, notificationsRoutes);
  app.use(`${apiPrefix}/advisor`, advisorRoutes);
  app.use(`${apiPrefix}/providers`, providersRoutes);
  app.use(`${apiPrefix}/admin`, adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
