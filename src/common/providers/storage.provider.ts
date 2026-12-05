import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3Client, s3PresignClient, S3_BUCKET } from '../../config/storage.js';
import { SIGNATURE_BYTES } from '../utils/file-signature.js';

export const PRESIGNED_PUT_EXPIRY = 300; // 5 minutes
export const PRESIGNED_GET_EXPIRY = 300; // short-lived: the link is generated on every download

export interface StoredObjectInfo {
  exists: boolean;
  sizeBytes?: number;
  contentType?: string;
  /** First bytes of the object, for magic-number validation */
  head?: Uint8Array;
}

/** Content-Disposition value that forces a download and survives non-ASCII file names. */
function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\;]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export const storageProvider = {
  /** Signed PUT URL. The size and content type are part of the signature, so they cannot be changed. */
  async createUploadUrl(params: {
    key: string;
    mimeType: string;
    sizeBytes: number;
    metadata?: Record<string, string>;
  }): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: params.key,
      ContentType: params.mimeType,
      ContentLength: params.sizeBytes,
      Metadata: params.metadata,
    });
    return getSignedUrl(s3PresignClient, command, {
      expiresIn: PRESIGNED_PUT_EXPIRY,
      // keep content-length and content-type inside the signature
      signableHeaders: new Set(['content-type', 'content-length']),
    });
  },

  /** Signed GET URL that always downloads (never renders in the browser) with the stored type. */
  async createDownloadUrl(params: { key: string; fileName: string; mimeType: string }): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: S3_BUCKET,
      Key: params.key,
      ResponseContentDisposition: attachmentDisposition(params.fileName),
      ResponseContentType: params.mimeType,
    });
    return getSignedUrl(s3PresignClient, command, { expiresIn: PRESIGNED_GET_EXPIRY });
  },

  /** Looks at what is really stored: size, content type and the first bytes. */
  async inspect(key: string): Promise<StoredObjectInfo> {
    try {
      const meta = await s3Client.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
      const sizeBytes = Number(meta.ContentLength ?? 0);
      const object = await s3Client.send(
        new GetObjectCommand({ Bucket: S3_BUCKET, Key: key, Range: `bytes=0-${SIGNATURE_BYTES - 1}` }),
      );
      const bytes = object.Body ? await object.Body.transformToByteArray() : new Uint8Array();
      return { exists: true, sizeBytes, contentType: meta.ContentType, head: bytes };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return { exists: false };
      throw err;
    }
  },

  async deleteObject(key: string): Promise<void> {
    await s3Client.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  },
};
