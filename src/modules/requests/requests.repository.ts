import { prisma } from '../../config/database.js';
import type { RequestStatus, RequestPriority, Prisma } from '@prisma/client';

// ─── Types ────────────────────────────────────────────

export interface CreateRequestData {
  userId: string;
  categoryId: string;
  title: string;
  description: string;
  priority: RequestPriority;
  beneficiaryId?: string;
}

export interface UpdateRequestData {
  title?: string;
  description?: string;
  priority?: RequestPriority;
  beneficiaryId?: string | null;
  assignedToId?: string | null;
  resolvedAt?: Date | null;
  closedAt?: Date | null;
  cancelledAt?: Date | null;
  cancelReason?: string | null;
  status?: RequestStatus;
}

export interface AddTimelineData {
  requestId: string;
  actorId: string;
  fromStatus?: RequestStatus | null;
  toStatus: RequestStatus;
  note?: string;
}

export interface AddCommentData {
  requestId: string;
  authorId: string;
  content: string;
  isInternal: boolean;
}

/**
 * Staff visibility for advisors: requests assigned to them, plus the unassigned pool (never drafts).
 * Administrators pass nothing and see everything.
 */
function advisorVisibility(advisorId: string): Prisma.RequestWhereInput {
  return {
    OR: [{ assignedToId: advisorId }, { assignedToId: null, status: { not: 'DRAFT' } }],
  };
}

export interface FindManyParams {
  userId?: string; // scope — undefined = all (advisors/admins)
  advisorId?: string; // advisor scope (see advisorVisibility)
  status?: RequestStatus;
  priority?: RequestPriority;
  categoryId?: string;
  search?: string;
  sortBy?: 'createdAt' | 'updatedAt' | 'priority';
  sortOrder?: 'asc' | 'desc';
  /** Counts of comments exclude internal notes unless the viewer is staff */
  includeInternal: boolean;
  page: number;
  limit: number;
}

// ─── Select ───────────────────────────────────────────

/** `includeInternal=false` hides how many internal (staff-only) notes a request has. */
function buildRequestSelect(includeInternal: boolean) {
  return {
    id: true,
    userId: true,
    beneficiaryId: true,
    categoryId: true,
    title: true,
    description: true,
    status: true,
    priority: true,
    assignedToId: true,
    resolvedAt: true,
    closedAt: true,
    cancelledAt: true,
    cancelReason: true,
    createdAt: true,
    updatedAt: true,
    category: { select: { id: true, name: true } },
    assignedTo: { select: { id: true, firstName: true, lastName: true } },
    user: { select: { id: true, firstName: true, lastName: true } },
    _count: {
      select: {
        comments: { where: { deletedAt: null, ...(includeInternal ? {} : { isInternal: false }) } },
        documents: { where: { deletedAt: null } },
      },
    },
  } satisfies Prisma.RequestSelect;
}

const timelineActorSelect = { id: true, firstName: true, lastName: true } as const;

const commentSelect = {
  id: true,
  requestId: true,
  authorId: true,
  content: true,
  isInternal: true,
  createdAt: true,
  updatedAt: true,
  author: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.RequestCommentSelect;

// ─── Repository ───────────────────────────────────────

export const requestsRepository = {
  /** Categories a person can pick when creating a request (inactive ones are hidden). */
  async listActiveCategories() {
    return prisma.requestCategory.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true, description: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  },

  async findById(id: string, opts: { userId?: string; advisorId?: string; includeInternal?: boolean } = {}) {
    return prisma.request.findFirst({
      where: {
        id,
        deletedAt: null,
        ...(opts.userId ? { userId: opts.userId } : {}),
        ...(opts.advisorId ? { AND: [advisorVisibility(opts.advisorId)] } : {}),
      },
      select: buildRequestSelect(opts.includeInternal ?? false),
    });
  },

  async findMany(params: FindManyParams) {
    const {
      userId,
      advisorId,
      status,
      priority,
      categoryId,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      includeInternal,
      page,
      limit,
    } = params;

    const where: Prisma.RequestWhereInput = {
      deletedAt: null,
      ...(userId ? { userId } : {}),
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
      ...(categoryId ? { categoryId } : {}),
      AND: [
        ...(advisorId ? [advisorVisibility(advisorId)] : []),
        ...(search
          ? [
              {
                OR: [
                  { title: { contains: search, mode: 'insensitive' as const } },
                  { description: { contains: search, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };

    // Stable order: ties are broken by id so pages never overlap
    const primary: Prisma.RequestOrderByWithRelationInput =
      sortBy === 'priority'
        ? { priority: sortOrder }
        : sortBy === 'updatedAt'
          ? { updatedAt: sortOrder }
          : { createdAt: sortOrder };
    const orderBy: Prisma.RequestOrderByWithRelationInput[] = [primary, { id: 'asc' }];

    const [items, total] = await prisma.$transaction([
      prisma.request.findMany({
        where,
        select: buildRequestSelect(includeInternal),
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.request.count({ where }),
    ]);

    return { items, total };
  },

  async create(data: CreateRequestData) {
    return prisma.request.create({
      data: {
        userId: data.userId,
        categoryId: data.categoryId,
        title: data.title,
        description: data.description,
        priority: data.priority,
        beneficiaryId: data.beneficiaryId,
        status: 'DRAFT',
        timeline: {
          create: {
            actorId: data.userId,
            toStatus: 'DRAFT',
            note: 'Solicitud creada',
          },
        },
      },
      select: buildRequestSelect(false),
    });
  },

  async update(id: string, data: UpdateRequestData, includeInternal = false) {
    return prisma.request.update({
      where: { id },
      data,
      select: buildRequestSelect(includeInternal),
    });
  },

  /**
   * Compare-and-set status change: only applies if the request is still in `expected`.
   * Two advisors acting at the same time cannot both succeed. Returns false when someone else won.
   */
  async changeStatusIfCurrent(
    id: string,
    expected: RequestStatus,
    data: UpdateRequestData & { status: RequestStatus },
  ): Promise<boolean> {
    const result = await prisma.request.updateMany({
      where: { id, status: expected, deletedAt: null },
      data,
    });
    return result.count === 1;
  },

  async addTimelineEntry(data: AddTimelineData) {
    return prisma.requestTimeline.create({
      data: {
        requestId: data.requestId,
        actorId: data.actorId,
        fromStatus: data.fromStatus ?? null,
        toStatus: data.toStatus,
        note: data.note,
      },
    });
  },

  async addComment(data: AddCommentData) {
    return prisma.requestComment.create({
      data: {
        requestId: data.requestId,
        authorId: data.authorId,
        content: data.content,
        isInternal: data.isInternal,
      },
      select: commentSelect,
    });
  },

  async findComments(requestId: string, includeInternal: boolean) {
    return prisma.requestComment.findMany({
      where: {
        requestId,
        deletedAt: null,
        ...(includeInternal ? {} : { isInternal: false }),
      },
      select: commentSelect,
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
  },

  async findTimeline(requestId: string) {
    return prisma.requestTimeline.findMany({
      where: { requestId },
      select: {
        id: true,
        requestId: true,
        actorId: true,
        fromStatus: true,
        toStatus: true,
        note: true,
        createdAt: true,
        actor: { select: timelineActorSelect },
      },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
  },

  async softDelete(id: string) {
    await prisma.request.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  },

  async countByUser(userId: string): Promise<number> {
    return prisma.request.count({ where: { userId, deletedAt: null } });
  },

  // ── Reference checks used to stop users linking other people's records ──

  async beneficiaryBelongsToUser(beneficiaryId: string, userId: string): Promise<boolean> {
    const count = await prisma.beneficiary.count({
      where: { id: beneficiaryId, userId, deletedAt: null },
    });
    return count === 1;
  },

  async categoryIsActive(categoryId: string): Promise<boolean> {
    const count = await prisma.requestCategory.count({ where: { id: categoryId, isActive: true } });
    return count === 1;
  },
};
