import { PrismaClient } from '@prisma/client';
import { databaseUrl, env } from './env.js';
import { logger } from './logger.js';

// Prisma validates env("DATABASE_URL") from schema.prisma; the explicit datasourceUrl below takes
// precedence, and this fallback only guarantees the variable resolves (derived from DB_*, never configured).
process.env['DATABASE_URL'] ??= databaseUrl;

// Global singleton to prevent multiple instances during hot-reload
const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

// Query events are only emitted when LOG_QUERIES=true: logging every SQL statement
// (with its parameters) is slow and can leak personal data into the logs.
const logConfig = [
  ...(env.LOG_QUERIES ? [{ emit: 'event' as const, level: 'query' as const }] : []),
  { emit: 'event' as const, level: 'error' as const },
  { emit: 'event' as const, level: 'warn' as const },
];

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: databaseUrl,
    log: logConfig,
  });

if (process.env['NODE_ENV'] !== 'production') {
  globalForPrisma.prisma = prisma;
}

// Log Prisma events via Pino
type PrismaEventClient = {
  $on(event: 'query' | 'error' | 'warn', cb: (e: Record<string, unknown>) => void): void;
};
const events = prisma as unknown as PrismaEventClient;

if (env.LOG_QUERIES) {
  events.$on('query', (e) => {
    logger.debug({ query: e['query'], duration: `${String(e['duration'])}ms` }, 'DB query');
  });
}
events.$on('error', (e) => {
  logger.error({ message: e['message'], target: e['target'] }, 'DB error');
});
events.$on('warn', (e) => {
  logger.warn({ message: e['message'], target: e['target'] }, 'DB warning');
});

export async function connectDatabase(): Promise<void> {
  try {
    await prisma.$connect();
    logger.info('Database connected successfully');
  } catch (error) {
    logger.error({ error }, 'Failed to connect to database');
    throw error;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Database disconnected');
}

export default prisma;
