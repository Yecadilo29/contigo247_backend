import { prisma } from '../../config/database.js';
import type { DocumentType, DocumentFileStatus, Prisma } from '@prisma/client';

// ─── Access scope ─────────────────────────────────────

/**
 * Who is asking, expressed as a database filter so that access control is part of the query:
 *  - owner:   documents they uploaded
 *  - advisor: their own documents + documents attached to requests assigned to them
 *  - all:     administrators (every access is audited)
 */
export type DocumentScope =
  | { kind: 'owner'; userId: string }
  | { kind: 'advisor'; advisorId: string }
  | { kind: 'all' };

function scopeFilter(scope: DocumentScope): Prisma.DocumentWhereInput {
  switch (scope.kind) {
    case 'owner':
      return { userId: scope.userId };
    case 'advisor':
      return { OR: [{ userId: scope.advisorId }, { request: { assignedToId: scope.advisorId } }] };
    case 'all':
      return {};
  }
}

// ─── Types ────────────────────────────────────────────

export interface CreateDocumentData {
  userId: string;
  type: DocumentType;
  name: string;
  description?: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  requestId?: string;
  beneficiaryId?: string;
  expiresAt?: Date;
}

export interface FindManyDocumentsParams {
  scope: DocumentScope;
  type?: DocumentType;
  requestId?: string;
  beneficiaryId?: string;
  status?: DocumentFileStatus;
  page: number;
  limit: number;
}

// ─── Select ───────────────────────────────────────────

const documentSelect = {
  id: true,
  userId: true,
  requestId: true,
  beneficiaryId: true,
  type: true,
  name: true,
  description: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  uploadedAt: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DocumentSelect;

/** Internal use only (never serialized): includes the storage key. */
const documentWithKeySelect = { ...documentSelect, storageKey: true } satisfies Prisma.DocumentSelect;

// ─── Repository ───────────────────────────────────────

export const documentsRepository = {
  async create(data: CreateDocumentData) {
    return prisma.document.create({
      data: {
        userId: data.userId,
        type: data.type,
        name: data.name,
        description: data.description,
        storageKey: data.storageKey,
        mimeType: data.mimeType,
        sizeBytes: data.sizeBytes,
        requestId: data.requestId,
        beneficiaryId: data.beneficiaryId,
        expiresAt: data.expiresAt,
        status: 'PENDING',
      },
      select: documentSelect,
    });
  },

  async findById(id: string, scope: DocumentScope) {
    return prisma.document.findFirst({
      where: { id, deletedAt: null, ...scopeFilter(scope) },
      select: documentWithKeySelect,
    });
  },

  async findMany(params: FindManyDocumentsParams) {
    const { scope, type, requestId, beneficiaryId, status, page, limit } = params;

    const where: Prisma.DocumentWhereInput = {
      deletedAt: null,
      ...scopeFilter(scope),
      ...(type ? { type } : {}),
      ...(requestId ? { requestId } : {}),
      ...(beneficiaryId ? { beneficiaryId } : {}),
      ...(status ? { status } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.document.findMany({
        where,
        select: documentSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.document.count({ where }),
    ]);

    return { items, total };
  },

  /** Marks an upload as finished, but only if it is still pending (confirm is single-use). */
  async markUploaded(id: string): Promise<boolean> {
    const result = await prisma.document.updateMany({
      where: { id, status: 'PENDING', deletedAt: null },
      data: { status: 'UPLOADED', uploadedAt: new Date() },
    });
    return result.count === 1;
  },

  async markFailed(id: string): Promise<void> {
    await prisma.document.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'FAILED' },
    });
  },

  async softDelete(id: string): Promise<void> {
    await prisma.document.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'DELETED' },
    });
  },

  /** PENDING uploads that were never confirmed (abandoned or failed). */
  async findStalePending(olderThan: Date, take = 100) {
    return prisma.document.findMany({
      where: { status: 'PENDING', createdAt: { lt: olderThan }, deletedAt: null },
      select: { id: true, storageKey: true },
      take,
    });
  },

  async getFresh(id: string) {
    return prisma.document.findFirst({ where: { id }, select: documentSelect });
  },

  // ── Reference checks (prevent attaching files to other people's records) ──

  async requestAccessibleBy(requestId: string, userId: string): Promise<boolean> {
    const count = await prisma.request.count({
      where: { id: requestId, userId, deletedAt: null },
    });
    return count === 1;
  },

  async beneficiaryBelongsToUser(beneficiaryId: string, userId: string): Promise<boolean> {
    const count = await prisma.beneficiary.count({
      where: { id: beneficiaryId, userId, deletedAt: null },
    });
    return count === 1;
  },
};
