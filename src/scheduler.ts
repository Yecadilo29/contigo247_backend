import { logger } from './config/logger.js';
import { remindersService } from './modules/reminders/reminders.service.js';
import { authService } from './modules/auth/auth.service.js';
import { documentsService } from './modules/documents/documents.service.js';

interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

const JOBS: Job[] = [
  { name: 'dispatch-reminders', everyMs: 60_000, run: () => remindersService.dispatchDue() },
  { name: 'cleanup-expired-tokens', everyMs: 6 * 3600_000, run: () => authService.cleanupExpiredTokens() },
  { name: 'cleanup-stale-uploads', everyMs: 3600_000, run: () => documentsService.cleanupStaleUploads() },
];

/**
 * Minimal in-process scheduler. Each job runs one at a time (a slow run is skipped, never overlapped)
 * and a failure is logged without stopping the others. Returns a function that stops all timers.
 */
export function startScheduler(): () => void {
  const timers: NodeJS.Timeout[] = [];

  for (const job of JOBS) {
    let running = false;
    const tick = async (): Promise<void> => {
      if (running) return;
      running = true;
      try {
        const result = await job.run();
        if (result && typeof result === 'object' && Object.values(result).some((v) => typeof v === 'number' && v > 0)) {
          logger.info({ job: job.name, result }, 'Scheduled job finished');
        }
      } catch (err) {
        logger.error({ err, job: job.name }, 'Scheduled job failed');
      } finally {
        running = false;
      }
    };

    const timer = setInterval(() => void tick(), job.everyMs);
    timer.unref(); // timers must not keep the process alive on shutdown
    timers.push(timer);
  }

  // First pass shortly after boot (does not delay startup)
  const boot = setTimeout(() => {
    for (const job of JOBS) void job.run().catch((err: unknown) => logger.error({ err, job: job.name }, 'Boot job failed'));
  }, 10_000);
  boot.unref();
  timers.push(boot);

  logger.info({ jobs: JOBS.map((j) => j.name) }, 'Scheduler started');
  return () => timers.forEach((t) => clearTimeout(t));
}
