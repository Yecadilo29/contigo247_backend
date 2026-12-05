/**
 * Startup preparation: the API leaves the database ready by itself, so nobody has to run
 * migrations or seeds by hand.
 *
 *   1. connect (explaining in plain words what is wrong when it cannot)
 *   2. create the database if it does not exist
 *   3. apply pending migrations   (AUTO_MIGRATE, default on)
 *   4. insert base data           (AUTO_SEED, default on): roles, categories and the first administrator
 *
 * The Prisma CLI is the only supported way to apply migrations, so it is run as a child process with
 * the connection URL built from DB_* (never written to disk). Prisma serialises concurrent
 * `migrate deploy` runs with a database lock, so several instances starting together are safe.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database.js';
import { buildDatabaseUrl } from '../config/db-url.js';
import { databaseUrl, env, isDevelopment, isTest } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ensureHealthProviders, ensureRolesAndCategories, ensureSuperAdmin } from './base-data.js';

// src/bootstrap → backend/ (and dist/bootstrap → backend/ once compiled)
const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const PRISMA_CLI = path.join(BACKEND_ROOT, 'node_modules', 'prisma', 'build', 'index.js');
const SAFE_DB_NAME = /^[A-Za-z0-9_]{1,63}$/;
const CLI_TIMEOUT_MS = 120_000;

/** Error whose message is already written for a person, not a stack trace. */
export class StartupError extends Error {}

interface CliResult {
  code: number;
  output: string;
}

function runPrismaCli(args: string[], input?: string, url: string = databaseUrl): Promise<CliResult> {
  if (!existsSync(PRISMA_CLI)) {
    return Promise.reject(
      new StartupError('No se encontró el CLI de Prisma. Ejecuta "pnpm install" dentro de la carpeta backend.'),
    );
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PRISMA_CLI, ...args], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: url, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const timer = setTimeout(() => child.kill(), CLI_TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
    child.stdin.end(input ?? '');
  });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function errorCode(err: unknown): string | undefined {
  if (err instanceof Prisma.PrismaClientInitializationError) return err.errorCode;
  return undefined;
}

/** Translates the connection failures people actually hit into something they can act on. */
function explainConnectionError(err: unknown): string {
  const where = `${env.DB_HOST}:${env.DB_PORT}`;
  switch (errorCode(err)) {
    case 'P1001':
      return `No se pudo conectar a PostgreSQL en ${where}. Verifica que el servidor esté encendido y que DB_HOST y DB_PORT en backend/.env sean correctos.`;
    case 'P1000':
      return `PostgreSQL en ${where} rechazó el usuario o la contraseña. Revisa DB_USER y DB_PASSWORD en backend/.env.`;
    case 'P1002':
      return `PostgreSQL en ${where} no respondió a tiempo.`;
    case 'P1011':
      return 'La conexión a PostgreSQL falló al negociar TLS. Si tu servidor no usa SSL, deja DB_SSL=false.';
    default:
      return `No se pudo conectar a la base de datos "${env.DB_NAME}" en ${where}.`;
  }
}

async function createDatabase(): Promise<void> {
  if (!SAFE_DB_NAME.test(env.DB_NAME)) {
    throw new StartupError(
      `La base de datos "${env.DB_NAME}" no existe y su nombre tiene caracteres especiales; créala manualmente.`,
    );
  }
  // Connect to the always-present maintenance database to issue CREATE DATABASE
  const maintenanceUrl = buildDatabaseUrl({
    host: env.DB_HOST,
    port: env.DB_PORT,
    name: 'postgres',
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    schema: 'public',
    ssl: env.DB_SSL,
  });
  const result = await runPrismaCli(['db', 'execute', '--stdin', '--url', maintenanceUrl], `CREATE DATABASE "${env.DB_NAME}";`, maintenanceUrl);
  if (result.code !== 0) {
    logger.debug({ output: result.output.slice(-1500) }, 'CREATE DATABASE failed');
    throw new StartupError(
      `La base de datos "${env.DB_NAME}" no existe y el usuario "${env.DB_USER}" no pudo crearla. Créala con: CREATE DATABASE ${env.DB_NAME};`,
    );
  }
  logger.info({ database: env.DB_NAME }, 'Base de datos creada');
}

async function connectWithRecovery(): Promise<void> {
  const MAX_ATTEMPTS = 5;
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$connect();
      logger.info('Base de datos conectada');
      return;
    } catch (err) {
      const code = errorCode(err);

      if (code === 'P1003') {
        logger.warn({ database: env.DB_NAME }, 'La base de datos no existe; creándola…');
        await createDatabase();
        continue;
      }
      // The server may simply still be starting: wait a little before giving up
      if ((code === 'P1001' || code === 'P1002') && attempt < MAX_ATTEMPTS) {
        logger.warn({ attempt, of: MAX_ATTEMPTS }, `${explainConnectionError(err)} Reintentando…`);
        await sleep(2_000);
        continue;
      }
      throw new StartupError(explainConnectionError(err));
    }
  }
}

// Errors that mean "the database does not match what the migrations expect" (old schema, half-applied run...)
const SCHEMA_CONFLICT = /P3005|P3006|P3009|P3018|already exists/i;

/**
 * A development database is disposable when it has no real data: no `users` table at all (nothing of this app
 * lives there) or at most one user (the administrator that the seed itself creates).
 */
async function developmentDatabaseIsDisposable(): Promise<{ disposable: boolean; users: number }> {
  const [exists] = await prisma.$queryRaw<Array<{ t: string | null }>>`SELECT to_regclass('public.users')::text AS t`;
  if (!exists?.t) return { disposable: true, users: 0 };
  const [row] = await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM "users"`;
  const users = row?.n ?? 0;
  return { disposable: users <= 1, users };
}

async function applyMigrations(): Promise<void> {
  const schemaArgs = ['--schema', path.join('prisma', 'schema.prisma')];
  let result = await runPrismaCli(['migrate', 'deploy', ...schemaArgs]);
  let existingUsers: number | undefined;

  if (result.code !== 0 && SCHEMA_CONFLICT.test(result.output) && isDevelopment && env.AUTO_RESET_DEV_DB) {
    let disposable = false;
    try {
      const check = await developmentDatabaseIsDisposable();
      disposable = check.disposable;
      existingUsers = check.users;
    } catch (err) {
      logger.warn({ err }, 'No se pudo comprobar si la base de datos de desarrollo se puede reconstruir');
    }
    if (disposable) {
      logger.warn(
        'La base de datos de desarrollo tiene un esquema de una versión anterior y no contiene datos reales: la reconstruyo desde cero.',
      );
      await prisma.$disconnect();
      const reset = await runPrismaCli(['migrate', 'reset', '--force', '--skip-seed', '--skip-generate', ...schemaArgs]);
      if (reset.code !== 0) {
        logger.error({ output: reset.output.trim().slice(-3000) }, 'Falló la reconstrucción de la base de datos');
      }
      result = reset;
    }
  }

  const summary = result.output.trim();
  if (result.code !== 0) {
    logger.error({ output: summary.slice(-3000) }, 'Falló la aplicación de migraciones');
    const dbName = env.DB_NAME;
    const hint = SCHEMA_CONFLICT.test(summary)
      ? ` La base de datos "${dbName}" tiene tablas o un intento de migración de otra versión del proyecto` +
        (existingUsers !== undefined && existingUsers > 1
          ? ` y ${existingUsers} usuarios, por eso NO la borro sola. Elige una opción: (1) cambia DB_NAME en backend/.env por un nombre nuevo (p. ej. ${dbName}_v2; el backend crea la base solo y no se pierde nada), o (2) si esos datos no te sirven, ejecuta "pnpm db:reset" dentro de backend (borra TODO lo de "${dbName}").`
          : `. Usa una base de datos vacía o ejecuta "pnpm db:reset" dentro de backend (borra todo lo de "${dbName}").`) +
        ' Revisa también que backend/prisma/migrations tenga una sola carpeta "..._init".'
      : ' Revisa el detalle anterior en el log.';
    throw new StartupError(`No se pudieron aplicar las migraciones.${hint}`);
  }
  if (/No pending migrations/i.test(summary)) {
    logger.info('Migraciones al día');
  } else {
    logger.info({ output: summary.slice(-1500) }, 'Migraciones aplicadas');
  }
}

async function seedBaseData(): Promise<void> {
  const { roleIds, categories } = await ensureRolesAndCategories(prisma);
  const providers = await ensureHealthProviders(prisma);
  logger.info({ roles: roleIds.size, categories, providers }, 'Datos base listos');

  const admin = await ensureSuperAdmin(prisma, roleIds, {
    email: env.SEED_SUPER_ADMIN_EMAIL,
    password: env.SEED_SUPER_ADMIN_PASS,
    allowGenerate: isDevelopment,
  });

  if (admin.status === 'created') {
    logger.info({ email: admin.email }, 'Administrador inicial creado');
    if (admin.generatedPassword) {
      // Shown once, on the developer's own terminal, only in development
      process.stdout.write(
        `\n  ╔══ ADMINISTRADOR INICIAL (solo desarrollo, se muestra una vez) ══\n` +
          `  ║ correo:     ${admin.email}\n` +
          `  ║ contraseña: ${admin.generatedPassword}\n` +
          `  ╚══ Para fijar la tuya: SEED_SUPER_ADMIN_EMAIL y SEED_SUPER_ADMIN_PASS en backend/.env\n\n`,
      );
    }
  } else if (admin.status === 'skipped') {
    logger.warn(admin.reason);
  }
}

/** Runs the whole startup preparation. Throws StartupError with a readable message when it cannot finish. */
export async function prepareDatabase(): Promise<void> {
  await connectWithRecovery();

  if (isTest) return;

  if (env.AUTO_MIGRATE) await applyMigrations();
  else logger.info('AUTO_MIGRATE=false: no se aplican migraciones automáticamente');

  if (env.AUTO_SEED) await seedBaseData();
}
