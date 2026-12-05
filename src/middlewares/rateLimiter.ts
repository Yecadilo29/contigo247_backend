import rateLimit from 'express-rate-limit';
import type { Request, Response } from 'express';
import { env, isDevelopment, isTest } from '../config/env.js';
import type { ApiErrorResponse } from '../common/types/index.js';

/**
 * Rate limiting.
 *
 * Design rules (each one fixes a real problem the previous version had):
 *
 *  1. EVERY endpoint family gets its OWN limiter instance, and therefore its own counter. Sharing one instance
 *     between register / forgot-password / verify-email / change-password made a handful of harmless requests
 *     to different endpoints add up to "Demasiados intentos" on the very first registration.
 *  2. Only the requests that are actually suspicious are counted:
 *       - login / change-password / verify-email / reset-password count FAILED attempts only
 *         (`skipSuccessfulRequests`), so a user who types the right password is never throttled;
 *       - register counts only accounts that were actually created (`skipFailedRequests`), so a typo in the
 *         form or a "this e-mail already exists" answer does not burn the budget.
 *  3. Login additionally has a per-account bucket (keyed by e-mail) next to the per-IP one, so one noisy IP
 *     cannot lock everybody that shares it (NAT, office, the Next.js dev proxy) and an attacker rotating IPs
 *     still cannot guess one account's password endlessly. The database lock (5 failures → 15 min) stays on top.
 *  4. The general limiter is sized for a single-page app that polls and refreshes (hundreds of calls per
 *     quarter hour are normal) and ignores CORS preflights and the token refresh (which has its own bucket).
 *  5. The answer says HOW LONG to wait, instead of a generic "try again in a few minutes".
 *
 * Counters live in memory: with several API replicas, plug a shared store (e.g. Redis) in `makeLimiter`.
 * Behind a reverse proxy set TRUST_PROXY so `req.ip` is the real client address, not the proxy's.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Development gets a much wider margin: hot reloads, React strict mode and manual testing produce bursts. */
const DEV_FACTOR = 10;
const scale = (value: number): number => (isDevelopment ? value * DEV_FACTOR : value);

/** "Hola, espera 3 minutos" — rounds up so the user never retries a second too early. */
export function waitText(resetTime: Date | undefined, now: number = Date.now()): string {
  if (!resetTime) return 'unos minutos';
  const seconds = Math.max(1, Math.ceil((resetTime.getTime() - now) / 1000));
  if (seconds < 60) return `${seconds} segundo${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} minuto${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hora${hours === 1 ? '' : 's'}`;
}

interface LimiterOptions {
  /** What happened, in the user's language. The wait time is appended automatically. */
  message: string;
  limit: number;
  windowMs?: number;
  /** Count only failed requests (status ≥ 400). */
  skipSuccessfulRequests?: boolean;
  /** Count only successful requests. */
  skipFailedRequests?: boolean;
  /** Bucket identity. Defaults to the client IP. */
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

const makeLimiter = ({
  message,
  limit,
  windowMs,
  skipSuccessfulRequests,
  skipFailedRequests,
  keyGenerator,
  skip,
}: LimiterOptions) =>
  rateLimit({
    windowMs: windowMs ?? env.RATE_LIMIT_WINDOW_MS,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: skipSuccessfulRequests ?? false,
    skipFailedRequests: skipFailedRequests ?? false,
    ...(keyGenerator ? { keyGenerator } : {}),
    // Never throttle the automated test-suite unless a test opts in explicitly
    skip: (req) => (isTest && process.env['ENABLE_RATE_LIMIT_IN_TESTS'] !== 'true') || (skip?.(req) ?? false),
    handler: (req: Request, res: Response) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const response: ApiErrorResponse = {
        success: false,
        error: { code: 'RATE_LIMIT_EXCEEDED', message: `${message} Inténtalo de nuevo en ${waitText(resetTime)}.` },
      };
      res.status(429).json(response);
    },
  });

/** Bucket per e-mail address typed in the body (falls back to the IP when there is none). */
const byEmail =
  (prefix: string) =>
  (req: Request): string => {
    const body = req.body as { email?: unknown } | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
    return email ? `${prefix}:${email}` : `${prefix}-ip:${req.ip ?? 'unknown'}`;
  };

// ─── Whole API ────────────────────────────────────────

/** General API traffic (per IP, per window). Preflights and the token refresh are not counted here. */
export const generalLimiter = makeLimiter({
  message: 'Hiciste demasiadas solicitudes seguidas.',
  limit: env.RATE_LIMIT_MAX_GENERAL ?? scale(600),
  skip: (req) => req.method === 'OPTIONS' || req.path.endsWith('/auth/refresh'),
});

// ─── Auth endpoints (one limiter each = one counter each) ──

/** Sign-up: only created accounts count. 20/hour per IP in production. */
export const registerLimiter = makeLimiter({
  message: 'Se crearon demasiadas cuentas desde esta conexión.',
  limit: env.RATE_LIMIT_MAX_REGISTER ?? scale(20),
  windowMs: HOUR,
  skipFailedRequests: true,
});

/** Login, bucket 1: failed attempts from one IP (generous: many people can share an IP). */
export const loginIpLimiter = makeLimiter({
  message: 'Hubo demasiados intentos fallidos de inicio de sesión desde esta conexión.',
  limit: env.RATE_LIMIT_MAX_LOGIN_IP ?? scale(30),
  skipSuccessfulRequests: true,
});

/** Login, bucket 2: failed attempts against ONE account, whatever the IP. */
export const loginAccountLimiter = makeLimiter({
  message: 'Hubo demasiados intentos fallidos con este correo.',
  limit: env.RATE_LIMIT_MAX_LOGIN_ACCOUNT ?? scale(10),
  skipSuccessfulRequests: true,
  keyGenerator: byEmail('login'),
});

/** "Forgot my password": each call sends an e-mail, so cap it per account and per IP. */
export const forgotPasswordLimiter = makeLimiter({
  message: 'Ya pediste varios enlaces de recuperación.',
  limit: env.RATE_LIMIT_MAX_AUTH ?? scale(5),
  windowMs: HOUR,
  keyGenerator: byEmail('forgot'),
});

/** Resend the verification e-mail (the service also enforces a 60 s cooldown per account). */
export const resendVerificationLimiter = makeLimiter({
  message: 'Ya pediste varios correos de verificación.',
  limit: env.RATE_LIMIT_MAX_AUTH ?? scale(5),
  windowMs: HOUR,
  keyGenerator: byEmail('resend'),
});

/** Token-guessing protection for the single-use links of the e-mails: only failures count. */
export const tokenLinkLimiter = makeLimiter({
  message: 'Hubo demasiados intentos con enlaces inválidos.',
  limit: env.RATE_LIMIT_MAX_AUTH ?? scale(10),
  skipSuccessfulRequests: true,
});

/** Change password while signed in: only wrong "current password" answers count. */
export const changePasswordLimiter = makeLimiter({
  message: 'Hubo demasiados intentos fallidos al cambiar la contraseña.',
  limit: env.RATE_LIMIT_MAX_AUTH ?? scale(10),
  skipSuccessfulRequests: true,
});

/**
 * Token refresh / logout. Happens on every page load, so successful ones are free; failed ones
 * (no cookie, expired session) are capped so a broken client cannot hammer the endpoint in a loop.
 */
export const refreshLimiter = makeLimiter({
  message: 'Se intentó renovar la sesión demasiadas veces sin éxito.',
  limit: env.RATE_LIMIT_MAX_REFRESH ?? scale(60),
  skipSuccessfulRequests: true,
});

// ─── Other areas ──────────────────────────────────────

/** Admin area. */
export const adminLimiter = makeLimiter({
  message: 'Demasiadas solicitudes administrativas.',
  limit: env.RATE_LIMIT_MAX_ADMIN,
});

/** Upload initiation (per hour). */
export const uploadLimiter = makeLimiter({
  message: 'Demasiadas solicitudes de carga.',
  limit: env.RATE_LIMIT_MAX_UPLOAD,
  windowMs: HOUR,
});
