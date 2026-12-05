// Load env vars FIRST — before any other import
import 'dotenv/config';

import { createApp } from './app.js';
import { disconnectDatabase } from './config/database.js';
import { prepareDatabase, StartupError } from './bootstrap/database.js';
import { logger } from './config/logger.js';
import { env } from './config/env.js';
import { ensureBucket, storageStatus } from './config/storage.js';
import { ensureMinioRunning, handleRejectedCredentials } from './bootstrap/minio.js';
import { backfillUserFolders } from './common/storage/user-folders.js';
import { startScheduler } from './scheduler.js';

const SHUTDOWN_TIMEOUT_MS = 30_000;

async function main(): Promise<void> {
  // Connects, creates the database if needed, applies migrations and inserts base data
  await prepareDatabase();

  if (env.S3_AUTO_START_MINIO || env.S3_AUTO_CREATE_BUCKET) {
    // In the background: an absent MinIO must not delay the API (uploads report the error if it stays down)
    void ensureMinioRunning()
      .then(async () => {
        if (!env.S3_AUTO_CREATE_BUCKET) return false;
        const ready = await ensureBucket();
        if (!ready && storageStatus.lastFailure === 'forbidden' && (await handleRejectedCredentials())) {
          return ensureBucket();
        }
        return ready;
      })
      .then((ready) => (ready ? backfillUserFolders() : undefined))
      .catch((err: unknown) => logger.error({ err }, 'Could not prepare the storage bucket and user folders at startup'));
  }

  const app = createApp();

  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV, prefix: env.API_PREFIX }, `CONTIGO 24/7 API running on port ${env.PORT}`);
  });

  // Slow-client / slowloris protection. headersTimeout must stay above keepAliveTimeout,
  // and keepAliveTimeout above the proxy's upstream keepalive idle time.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  server.maxHeadersCount = 100;

  const stopScheduler = env.SCHEDULER_ENABLED ? startScheduler() : () => undefined;

  // ── Graceful shutdown ────────────────────────────────
  let shuttingDown = false;
  async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutdown signal received — closing server gracefully');

    const forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    stopScheduler();
    server.close(() => {
      void (async () => {
        try {
          await disconnectDatabase();
        } catch (err) {
          logger.error({ err }, 'Error during database disconnect');
        }
        clearTimeout(forceTimer);
        process.exit(exitCode);
      })();
    });
    server.closeIdleConnections();
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'Unhandled Promise Rejection');
    if (env.NODE_ENV === 'production') void shutdown('unhandledRejection', 1);
  });

  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught Exception — shutting down');
    void shutdown('uncaughtException', 1);
  });
}

main().catch((err: unknown) => {
  if (err instanceof StartupError) {
    // A configuration / environment problem: say what to do, without a stack trace
    logger.fatal(err.message);
  } else {
    logger.fatal({ err }, 'Failed to start server');
  }
  process.exit(1);
});
