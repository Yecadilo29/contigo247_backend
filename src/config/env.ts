import { z } from 'zod';
import { buildDatabaseUrl } from './db-url.js';

const envSchema = z.object({
  // App
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_PREFIX: z.string().default('/api/v1'),

  // Database (individual variables — no connection string)
  DB_HOST: z.string().min(1, 'DB_HOST is required'),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  DB_NAME: z.string().min(1, 'DB_NAME is required'),
  DB_USER: z.string().min(1, 'DB_USER is required'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required'),
  DB_SCHEMA: z.string().min(1).default('public'),
  DB_SSL: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

  // Tokens
  PASSWORD_RESET_EXPIRES_MINUTES: z.coerce.number().int().positive().default(60),
  EMAIL_VERIFY_EXPIRES_HOURS: z.coerce.number().int().positive().default(24),

  // CORS / frontend
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  // Public URL of the web app; used to build links in emails (verify e-mail, reset password)
  APP_URL: z.string().url().optional(),

  // Reverse proxy: number of trusted proxy hops in front of the API (0 = none, 1 = Nginx).
  // Needed so req.ip is the real client and X-Forwarded-For cannot be spoofed.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

  // Auth behaviour
  // true  → new accounts start PENDING_VERIFICATION and must confirm their e-mail (production default)
  // false → new accounts are ACTIVE immediately (local development without an SMTP server)
  EMAIL_VERIFICATION_REQUIRED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),

  // Logging
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  LOG_QUERIES: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),

  // S3 / MinIO
  S3_ENDPOINT: z.string().url(),
  // Address the BROWSER uses to reach the storage (presigned upload/download URLs are signed for it).
  // Inside Docker the API talks to http://minio:9000 but browsers need e.g. http://localhost:9050.
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().default('us-east-1'),
  S3_FORCE_PATH_STYLE: z
    .string()
    .transform((v) => v === 'true')
    .default('true'),
  // Starts the local MinIO Docker container by itself when S3_ENDPOINT is on this machine and nothing answers.
  // Default: on outside production. Set to false if you manage MinIO yourself.
  S3_AUTO_START_MINIO: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? process.env['NODE_ENV'] !== 'production' : v === 'true')),
  // Host port of the MinIO container started by this app (kept apart from any MinIO you already run on 9000).
  S3_MINIO_PORT: z.coerce.number().int().min(1).max(65535).default(9050),
  // Host port of its web console (9001 is usually taken by the other MinIO).
  S3_MINIO_CONSOLE_PORT: z.coerce.number().int().min(1).max(65535).default(9051),
  // Image for that container. A MinIO image already downloaded on this machine is reused before pulling.
  S3_MINIO_IMAGE: z.string().default('quay.io/minio/minio:latest'),
  // Creates the bucket on startup if it does not exist (local MinIO). Keep false with managed S3/R2.
  S3_AUTO_CREATE_BUCKET: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),

  // Startup preparation (see bootstrap/database.ts). Both are idempotent; turn off AUTO_MIGRATE when migrations
  // are applied by a separate deployment step (the production compose file does this).
  AUTO_MIGRATE: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
  AUTO_SEED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
  // DEVELOPMENT ONLY. If the migrations cannot be applied because the database still holds the schema of an older
  // version of the project, and it holds no real data (at most the first administrator), it is rebuilt automatically.
  // Never applies outside development; set false to be asked instead.
  AUTO_RESET_DEV_DB: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),

  // Background jobs (reminders, token / stale-upload cleanup). Set false on all but one instance if you scale out.
  SCHEDULER_ENABLED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),

  // Email
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM_NAME: z.string().default('CONTIGO 24/7'),
  SMTP_FROM_EMAIL: z.string().email(),

  // Rate Limiting
  // Window of the per-IP / per-account buckets (default 15 min). Every limit below is OPTIONAL: when absent,
  // middlewares/rateLimiter.ts uses its own default (production values; development gets 10× more room).
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  RATE_LIMIT_MAX_GENERAL: z.coerce.number().int().positive().optional(), // all API calls per IP and window (600)
  RATE_LIMIT_MAX_REGISTER: z.coerce.number().int().positive().optional(), // accounts created per IP per hour (20)
  RATE_LIMIT_MAX_LOGIN_IP: z.coerce.number().int().positive().optional(), // failed logins per IP and window (30)
  RATE_LIMIT_MAX_LOGIN_ACCOUNT: z.coerce.number().int().positive().optional(), // failed logins per e-mail and window (10)
  RATE_LIMIT_MAX_REFRESH: z.coerce.number().int().positive().optional(), // failed session renewals per IP and window (60)
  RATE_LIMIT_MAX_AUTH: z.coerce.number().int().positive().optional(), // forgot/reset/verify/change-password (5–10)
  RATE_LIMIT_MAX_ADMIN: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_MAX_UPLOAD: z.coerce.number().int().positive().default(30),

  // File Upload
  MAX_FILE_SIZE_MB: z.coerce.number().int().positive().default(10),
  ALLOWED_MIME_TYPES: z
    .string()
    .default(
      'application/pdf,image/jpeg,image/png,image/webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),

  // Seed
  SEED_SUPER_ADMIN_EMAIL: z.string().email().optional(),
  SEED_SUPER_ADMIN_PASS: z.string().optional(),
});

const PLACEHOLDER_SECRET = /(change[-_ ]?me|changeme|example|your[-_ ]?secret|secret[-_ ]?here|password|123456)/i;

// An empty value in .env ("APP_URL=") means "not set", not "an empty string"
const rawEnv = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
const parsed = envSchema.safeParse(rawEnv);

if (!parsed.success) {
  console.error('❌ Variables de entorno inválidas / Invalid environment variables:');
  for (const error of parsed.error.errors) {
    console.error(`  - ${error.path.join('.')}: ${error.message}`);
  }
  console.error('  ► Revisa backend/.env (usa backend/.env.example como guía). Ejecuta el comando desde la carpeta backend.');
  process.exit(1);
}

export const env = parsed.data;

// When the app manages its own local MinIO, it lives on S3_MINIO_PORT whatever port S3_ENDPOINT still says
// (so an old .env pointing to 9000 cannot collide with another MinIO running there).
if (env.S3_AUTO_START_MINIO) {
  const isLocal = (u: URL): boolean => u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  const own = `http://127.0.0.1:${env.S3_MINIO_PORT}`;
  if (isLocal(new URL(env.S3_ENDPOINT))) env.S3_ENDPOINT = own;
  if (env.S3_PUBLIC_ENDPOINT && isLocal(new URL(env.S3_PUBLIC_ENDPOINT))) env.S3_PUBLIC_ENDPOINT = own;
}

// ── Production safety checks ──────────────────────────
if (env.NODE_ENV === 'production') {
  const problems: string[] = [];
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'DB_PASSWORD', 'S3_SECRET_KEY'] as const) {
    if (PLACEHOLDER_SECRET.test(env[key])) {
      problems.push(`${key} looks like a placeholder value — generate a random one`);
    }
  }
  if (env.CORS_ORIGIN.split(',').some((o) => o.trim() === '*')) {
    problems.push('CORS_ORIGIN must list explicit origins in production (no "*")');
  }
  if (!env.EMAIL_VERIFICATION_REQUIRED) {
    problems.push('EMAIL_VERIFICATION_REQUIRED=false is not allowed in production');
  }
  if (problems.length > 0) {
    console.error('❌ Unsafe production configuration:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
}

/** Connection string assembled from DB_* — used by PrismaClient; never configured directly. */
export const databaseUrl = buildDatabaseUrl({
  host: env.DB_HOST,
  port: env.DB_PORT,
  name: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  schema: env.DB_SCHEMA,
  ssl: env.DB_SSL,
});

export const isDevelopment = env.NODE_ENV === 'development';
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

export const allowedMimeTypes = env.ALLOWED_MIME_TYPES.split(',').map((t) => t.trim());
export const maxFileSizeBytes = env.MAX_FILE_SIZE_MB * 1024 * 1024;
const configuredOrigins = env.CORS_ORIGIN.split(',').map((o) => o.trim());
// In development "localhost" and "127.0.0.1" are the same machine: accept both so either URL works in the browser
export const corsOrigins = isDevelopment
  ? [...new Set(configuredOrigins.flatMap((o) => (o.includes('//localhost') ? [o, o.replace('//localhost', '//127.0.0.1')] : [o])))]
  : configuredOrigins;
const LOCAL_DEV_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
/** Is this browser Origin allowed to call the API? In development any localhost port works (Next moves to :3001 when :3000 is busy). */
export function isAllowedOrigin(origin: string): boolean {
  return corsOrigins.includes(origin) || (isDevelopment && LOCAL_DEV_ORIGIN.test(origin));
}
/** Base URL of the web app (first allowed origin unless APP_URL is set). */
export const appUrl = (env.APP_URL ?? corsOrigins[0] ?? 'http://localhost:3000').replace(/\/$/, '');
