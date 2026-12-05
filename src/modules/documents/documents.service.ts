import { randomUUID } from 'node:crypto';
import type { DocumentType, RoleName } from '@prisma/client';
import { storageProvider, PRESIGNED_PUT_EXPIRY, PRESIGNED_GET_EXPIRY } from '../../common/providers/storage.provider.js';
import { documentFolder } from '../../common/storage/layout.js';
import { ensureFolder } from '../../common/storage/user-folders.js';
import { documentsRepository } from './documents.repository.js';
import type { DocumentScope } from './documents.repository.js';
import type { InitiateUploadDto, ListDocumentsQueryDto } from './documents.dto.js';
import type { DocumentResponse, InitiateUploadResponse } from './documents.dto.js';
import {
  NotFoundError,
  BusinessRuleError,
  ExternalServiceError,
} from '../../common/errors/AppError.js';
import { matchesDeclaredType } from '../../common/utils/file-signature.js';
import { recordAudit } from '../../middlewares/auditLogger.js';
import { logger } from '../../config/logger.js';
import { maxFileSizeBytes } from '../../config/env.js';
import type { Request } from 'express';

// ─── Helpers ──────────────────────────────────────────

const STALE_PENDING_MS = 60 * 60 * 1000; // 1 hour

function scopeFor(actorId: string, roles: RoleName[]): DocumentScope {
  if (roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN')) return { kind: 'all' };
  if (roles.includes('ADVISOR')) return { kind: 'advisor', advisorId: actorId };
  return { kind: 'owner', userId: actorId };
}

/** Keeps only safe characters for the object key (the display name is stored separately). */
function sanitizeName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .slice(0, 80);
  return cleaned || 'documento';
}

interface DocumentRow {
  id: string;
  userId: string;
  requestId: string | null;
  beneficiaryId: string | null;
  type: string;
  name: string;
  description: string | null;
  mimeType: string;
  sizeBytes: number;
  status: string;
  uploadedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function formatResponse(doc: DocumentRow): DocumentResponse {
  return {
    id: doc.id,
    userId: doc.userId,
    requestId: doc.requestId,
    beneficiaryId: doc.beneficiaryId,
    type: doc.type,
    name: doc.name,
    description: doc.description,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    status: doc.status,
    uploadedAt: doc.uploadedAt,
    expiresAt: doc.expiresAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// ─── Service ──────────────────────────────────────────

export const documentsService = {
  /**
   * Step 1: register the document (PENDING) and return a presigned PUT URL.
   * The browser uploads straight to object storage with it.
   */
  async initiateUpload(userId: string, dto: InitiateUploadDto, req?: Request): Promise<InitiateUploadResponse> {
    // A user can only attach files to their OWN requests and beneficiaries
    if (dto.requestId && !(await documentsRepository.requestAccessibleBy(dto.requestId, userId))) {
      throw new NotFoundError('Solicitud no encontrada');
    }
    if (dto.beneficiaryId && !(await documentsRepository.beneficiaryBelongsToUser(dto.beneficiaryId, userId))) {
      throw new NotFoundError('Beneficiario no encontrado');
    }

    // usuarios/{userId}/(documentos|solicitudes/{id}|beneficiarios/{id})/{tipo}/{uuid}-{nombre}
    const folder = documentFolder({
      userId,
      type: dto.type as DocumentType,
      requestId: dto.requestId,
      beneficiaryId: dto.beneficiaryId,
    });
    const storageKey = `${folder}${randomUUID()}-${sanitizeName(dto.name)}`;
    // Makes the folder visible in MinIO (best effort, does not delay the upload)
    void ensureFolder(folder);

    const doc = await documentsRepository.create({
      userId,
      type: dto.type as DocumentType,
      name: dto.name,
      description: dto.description,
      storageKey,
      mimeType: dto.mimeType,
      sizeBytes: dto.sizeBytes,
      requestId: dto.requestId,
      beneficiaryId: dto.beneficiaryId,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });

    let uploadUrl: string;
    try {
      uploadUrl = await storageProvider.createUploadUrl({
        key: storageKey,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        metadata: { userId, documentId: doc.id },
      });
    } catch (err) {
      await documentsRepository.markFailed(doc.id);
      logger.error({ err, userId, documentId: doc.id }, 'Failed to generate presigned PUT URL');
      throw new ExternalServiceError('Almacenamiento', 'No se pudo iniciar la carga del documento');
    }

    recordAudit({
      userId,
      action: 'DOCUMENT_UPLOAD',
      resourceType: 'Document',
      resourceId: doc.id,
      detail: { stage: 'initiated', mimeType: dto.mimeType, sizeBytes: dto.sizeBytes },
      req,
    });

    return {
      document: formatResponse(doc),
      uploadUrl,
      uploadHeaders: { 'Content-Type': dto.mimeType },
      expiresIn: PRESIGNED_PUT_EXPIRY,
    };
  },

  /**
   * Step 2: the browser calls this after uploading. The stored object is inspected (existence, size,
   * real file signature) before the document becomes available; a mismatch deletes the object.
   */
  async confirmUpload(documentId: string, userId: string, req?: Request): Promise<DocumentResponse> {
    const doc = await documentsRepository.findById(documentId, { kind: 'owner', userId });
    if (!doc) throw new NotFoundError('Documento no encontrado');

    if (doc.status !== 'PENDING') {
      throw new BusinessRuleError('El documento ya fue procesado', 'DOCUMENT_ALREADY_PROCESSED');
    }

    let info;
    try {
      info = await storageProvider.inspect(doc.storageKey);
    } catch (err) {
      logger.error({ err, documentId }, 'Could not inspect uploaded object');
      throw new ExternalServiceError('Almacenamiento', 'No se pudo verificar el archivo. Inténtalo de nuevo.');
    }

    const reject = async (reason: string, message: string): Promise<never> => {
      await documentsRepository.markFailed(documentId);
      await storageProvider.deleteObject(doc.storageKey).catch(() => undefined);
      logger.warn({ documentId, userId, reason }, 'Uploaded file rejected');
      recordAudit({
        userId,
        action: 'DOCUMENT_UPLOAD',
        resourceType: 'Document',
        resourceId: documentId,
        detail: { stage: 'rejected', reason },
        req,
      });
      throw new BusinessRuleError(message, 'INVALID_UPLOAD');
    };

    if (!info.exists) {
      return reject('missing', 'No encontramos el archivo subido. Vuelve a intentarlo.');
    }
    if ((info.sizeBytes ?? 0) > maxFileSizeBytes || info.sizeBytes !== doc.sizeBytes) {
      return reject('size-mismatch', 'El tamaño del archivo no coincide con lo declarado.');
    }
    if (!matchesDeclaredType(doc.mimeType, info.head ?? new Uint8Array())) {
      return reject('signature-mismatch', 'El contenido del archivo no corresponde a su tipo declarado.');
    }

    const marked = await documentsRepository.markUploaded(documentId);
    if (!marked) throw new BusinessRuleError('El documento ya fue procesado', 'DOCUMENT_ALREADY_PROCESSED');

    recordAudit({
      userId,
      action: 'DOCUMENT_UPLOAD',
      resourceType: 'Document',
      resourceId: documentId,
      detail: { stage: 'confirmed', mimeType: doc.mimeType },
      req,
    });

    const fresh = await documentsRepository.getFresh(documentId);
    return formatResponse(fresh ?? { ...doc, status: 'UPLOADED', uploadedAt: new Date() });
  },

  /** Short-lived download link; every issuance is audited because documents are medical records. */
  async getPresignedDownloadUrl(
    documentId: string,
    actorId: string,
    actorRoles: RoleName[],
    req?: Request,
  ): Promise<{ url: string; expiresIn: number }> {
    const doc = await documentsRepository.findById(documentId, scopeFor(actorId, actorRoles));
    if (!doc) throw new NotFoundError('Documento no encontrado');

    if (doc.status !== 'UPLOADED') {
      throw new BusinessRuleError('El documento aún no está disponible', 'DOCUMENT_NOT_READY');
    }

    let url: string;
    try {
      url = await storageProvider.createDownloadUrl({
        key: doc.storageKey,
        fileName: doc.name,
        mimeType: doc.mimeType,
      });
    } catch (err) {
      logger.error({ err, documentId }, 'Failed to generate presigned GET URL');
      throw new ExternalServiceError('Almacenamiento', 'No se pudo generar el enlace de descarga');
    }

    recordAudit({
      userId: actorId,
      action: 'DOCUMENT_DOWNLOAD',
      resourceType: 'Document',
      resourceId: documentId,
      detail: { ownerId: doc.userId },
      req,
    });

    return { url, expiresIn: PRESIGNED_GET_EXPIRY };
  },

  async list(
    actorId: string,
    actorRoles: RoleName[],
    query: ListDocumentsQueryDto,
  ): Promise<{ items: DocumentResponse[]; total: number; page: number; limit: number }> {
    const { items, total } = await documentsRepository.findMany({
      scope: scopeFor(actorId, actorRoles),
      type: query.type as DocumentType | undefined,
      requestId: query.requestId,
      beneficiaryId: query.beneficiaryId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });

    return { items: items.map(formatResponse), total, page: query.page, limit: query.limit };
  },

  async delete(documentId: string, actorId: string, actorRoles: RoleName[], req?: Request): Promise<void> {
    // Only the owner (or an administrator) can delete; advisors can view but not destroy records
    const isAdmin = actorRoles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN');
    const scope: DocumentScope = isAdmin ? { kind: 'all' } : { kind: 'owner', userId: actorId };

    const doc = await documentsRepository.findById(documentId, scope);
    if (!doc) throw new NotFoundError('Documento no encontrado');

    await documentsRepository.softDelete(documentId);

    recordAudit({
      userId: actorId,
      action: 'DOCUMENT_DELETE',
      resourceType: 'Document',
      resourceId: documentId,
      detail: { ownerId: doc.userId },
      req,
    });

    // Remove the bytes in the background; the record is already hidden
    void storageProvider.deleteObject(doc.storageKey).catch((err: unknown) => {
      logger.error({ err, documentId }, 'Failed to delete object from storage');
    });
  },

  /** Housekeeping: uploads that were never confirmed are marked FAILED and their bytes removed. */
  async cleanupStaleUploads(): Promise<number> {
    const stale = await documentsRepository.findStalePending(new Date(Date.now() - STALE_PENDING_MS));
    for (const doc of stale) {
      await documentsRepository.markFailed(doc.id);
      await storageProvider.deleteObject(doc.storageKey).catch(() => undefined);
    }
    if (stale.length > 0) logger.info({ count: stale.length }, 'Stale uploads cleaned');
    return stale.length;
  },
};
