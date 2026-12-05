import { CreateBucketCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from './env.js';
import { logger } from './logger.js';

// ─── MinIO / S3-compatible clients ────────────────────

const credentials = {
  accessKeyId: env.S3_ACCESS_KEY,
  secretAccessKey: env.S3_SECRET_KEY,
};

// true for MinIO (path-style addressing); false for AWS S3 virtual-hosted style
const forcePathStyle = env.S3_FORCE_PATH_STYLE;

/** Used by the API itself (inside the private network). */
export const s3Client = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  credentials,
  forcePathStyle,
});

/**
 * Used ONLY to sign URLs handed to the browser. The signature covers the host name, so the URL
 * must be signed for the address the browser will really call.
 */
export const s3PresignClient = new S3Client({
  endpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
  region: env.S3_REGION,
  credentials,
  forcePathStyle,
});

export const S3_BUCKET = env.S3_BUCKET;

/** Why the last ensureBucket() call failed (lets the startup code react to rejected credentials). */
export const storageStatus: { lastFailure: 'forbidden' | 'unreachable' | null } = { lastFailure: null };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes sure the bucket exists (local MinIO). Retries while the storage server is still booting.
 * Resolves true when the bucket is usable. Never throws: the API can start and report the problem when a document is uploaded.
 */
export async function ensureBucket(attempts = 10, delayMs = 2_000): Promise<boolean> {
  storageStatus.lastFailure = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      try {
        await s3Client.send(new HeadBucketCommand({ Bucket: S3_BUCKET }));
        logger.info({ bucket: S3_BUCKET }, 'Storage bucket ready');
        return true;
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
        if (status !== 404) throw error;
      }
      await s3Client.send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
      logger.info({ bucket: S3_BUCKET }, 'Storage bucket created');
      return true;
    } catch (error) {
      const meta = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
      const status = meta.$metadata?.httpStatusCode;
      if (status === 403) {
        // Retrying cannot fix this one
        storageStatus.lastFailure = 'forbidden';
        return false;
      }
      if (attempt === 1 || attempt === attempts) {
        logger.warn(
          { bucket: S3_BUCKET, endpoint: env.S3_ENDPOINT, attempt, reason: meta.name ?? meta.message },
          attempt === attempts ? 'Could not verify the storage bucket' : 'Storage not reachable yet, retrying',
        );
      }
      if (attempt === attempts) {
        storageStatus.lastFailure = 'unreachable';
        return false;
      }
      await sleep(delayMs);
    }
  }
  return false;
}

/** Creates the zero-byte "folder" markers (idempotent: PUT overwrites the same empty object). */
export async function putFolderMarkers(keys: string[]): Promise<void> {
  await Promise.all(
    keys.map((Key) =>
      s3Client.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key, Body: '', ContentLength: 0 })),
    ),
  );
}
