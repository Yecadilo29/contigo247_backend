import { prisma } from '../../config/database.js';
import { logger } from '../../config/logger.js';
import { putFolderMarkers } from '../../config/storage.js';
import { folderChain, userFolderKeys } from './layout.js';

/** Creates the user's folder and every process sub-folder. Never throws (storage may be down). */
export async function ensureUserFolders(userId: string): Promise<boolean> {
  try {
    await putFolderMarkers(userFolderKeys(userId));
    return true;
  } catch (err) {
    logger.warn({ err, userId }, 'Could not create the storage folders of the user');
    return false;
  }
}

/** Creates one (possibly nested) folder such as usuarios/{id}/solicitudes/{requestId}/formulas/. Never throws. */
export async function ensureFolder(folder: string): Promise<void> {
  try {
    await putFolderMarkers(folderChain(folder));
  } catch (err) {
    logger.warn({ err, folder }, 'Could not create the storage folder');
  }
}

/**
 * Startup backfill: gives every existing account its folders. Runs in small batches so MinIO and the
 * database are not flooded; a failure only logs, because uploads create their own folder on demand.
 */
export async function backfillUserFolders(batchSize = 25): Promise<{ users: number; failed: number }> {
  let cursor: string | undefined;
  let users = 0;
  let failed = 0;
  for (;;) {
    const batch = await prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (batch.length === 0) break;
    const results = await Promise.all(batch.map((u) => ensureUserFolders(u.id)));
    users += batch.length;
    failed += results.filter((ok) => !ok).length;
    cursor = batch[batch.length - 1]!.id;
    // Storage is clearly unavailable: stop instead of retrying thousands of users
    if (failed >= batchSize) {
      logger.warn({ users, failed }, 'Storage folder backfill aborted: storage unavailable');
      return { users, failed };
    }
  }
  logger.info({ users, failed }, 'Storage folders ready for all users');
  return { users, failed };
}
