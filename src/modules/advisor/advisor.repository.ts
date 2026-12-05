import type {
  Prisma,
  RequestPriority,
  RequestStatus,
  SupportCaseStatus,
  SupportCaseType,
} from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { PageQuery } from '../../common/types/index.js';

// ─── Scopes ───────────────────────────────────────────

/** advisor → only what is theirs (or, for the request queue, still unassigned); admin → everything */
export type StaffScope = { kind: 'advisor'; advisorId: string } | { kind: 'all' };

// ─── Support cases ────────────────────────────────────

const supportCaseSelect = {
  id: true,
  userId: true,
  advisorId: true,
  requestId: true,
  type: true,
  status: true,
  priority: true,
  subject: true,
  description: true,
  resolution: true,
  resolvedAt: true,
  closedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SupportCaseSelect;

export interface FindManyCasesParams extends PageQuery {
  scope: StaffScope;
  userId?: string;
  status?: SupportCaseStatus;
  type?: SupportCaseType;
}

async function createCase(data: {
  userId: string;
  advisorId: string;
  requestId?: string;
  type: SupportCaseType;
  subject: string;
  description: string;
  priority: RequestPriority;
}) {
  return prisma.supportCase.create({ data: { ...data, status: 'OPEN' }, select: supportCaseSelect });
}

async function findCaseById(id: string, scope: StaffScope) {
  return prisma.supportCase.findFirst({
    where: { id, deletedAt: null, ...(scope.kind === 'advisor' ? { advisorId: scope.advisorId } : {}) },
    select: supportCaseSelect,
  });
}

async function findManyCases(params: FindManyCasesParams) {
  const { page = 1, limit = 20, scope, userId, status, type } = params;

  const where: Prisma.SupportCaseWhereInput = {
    deletedAt: null,
    ...(scope.kind === 'advisor' ? { advisorId: scope.advisorId } : {}),
    ...(userId ? { userId } : {}),
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
  };

  const [data, total] = await prisma.$transaction([
    prisma.supportCase.findMany({
      where,
      select: supportCaseSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.supportCase.count({ where }),
  ]);

  return { data, total };
}

async function updateCase(
  id: string,
  data: Prisma.SupportCaseUncheckedUpdateInput,
) {
  return prisma.supportCase.update({ where: { id }, data, select: supportCaseSelect });
}

/** Close only if it is still open (avoids double-closing under concurrency). */
async function closeCaseIfOpen(id: string, resolution: string): Promise<boolean> {
  const now = new Date();
  const r = await prisma.supportCase.updateMany({
    where: { id, deletedAt: null, status: { not: 'CLOSED' } },
    data: { status: 'CLOSED', resolution, resolvedAt: now, closedAt: now },
  });
  return r.count === 1;
}

// ─── Requests (staff queue) ───────────────────────────

const queueSelect = {
  id: true,
  title: true,
  status: true,
  priority: true,
  createdAt: true,
  updatedAt: true,
  assignedToId: true,
  user: { select: { id: true, firstName: true, lastName: true } },
  category: { select: { id: true, name: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { comments: true, documents: true } },
} satisfies Prisma.RequestSelect;

export interface QueueParams extends PageQuery {
  scope: StaffScope;
  status?: RequestStatus;
  priority?: RequestPriority;
  categoryId?: string;
  search?: string;
  assignedToMe?: boolean;
}

async function findRequestsForStaff(params: QueueParams) {
  const { page = 1, limit = 20, scope, status, priority, categoryId, search, assignedToMe } = params;

  const where: Prisma.RequestWhereInput = {
    deletedAt: null,
    // Drafts belong to the person who is still writing them
    status: status ?? { not: 'DRAFT' },
    ...(priority ? { priority } : {}),
    ...(categoryId ? { categoryId } : {}),
    // Advisors work their own cases plus the unassigned pool; admins see everything
    ...(scope.kind === 'advisor'
      ? assignedToMe
        ? { assignedToId: scope.advisorId }
        : { OR: [{ assignedToId: scope.advisorId }, { assignedToId: null }] }
      : assignedToMe
        ? { assignedToId: { not: null } }
        : {}),
    ...(search
      ? {
          AND: [
            {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
              ],
            },
          ],
        }
      : {}),
  };

  const [data, total] = await prisma.$transaction([
    prisma.request.findMany({
      where,
      select: queueSelect,
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.request.count({ where }),
  ]);

  return { data, total };
}

/** Takes an unassigned, still-open request (compare-and-set: only if nobody has it). */
async function claimUnassigned(requestId: string, advisorId: string): Promise<boolean> {
  const r = await prisma.request.updateMany({
    where: {
      id: requestId,
      deletedAt: null,
      assignedToId: null,
      status: { notIn: ['DRAFT', 'RESOLVED', 'CLOSED', 'CANCELLED'] },
    },
    data: { assignedToId: advisorId },
  });
  return r.count === 1;
}

/** Admin (re)assignment of an open request. */
async function reassign(requestId: string, advisorId: string): Promise<boolean> {
  const r = await prisma.request.updateMany({
    where: { id: requestId, deletedAt: null, status: { notIn: ['DRAFT', 'CLOSED', 'CANCELLED'] } },
    data: { assignedToId: advisorId },
  });
  return r.count === 1;
}

// ─── Reference checks ─────────────────────────────────

async function findActiveUser(userId: string) {
  return prisma.user.findFirst({ where: { id: userId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
}

async function isActiveStaff(userId: string): Promise<boolean> {
  return (
    (await prisma.user.count({
      where: {
        id: userId,
        status: 'ACTIVE',
        deletedAt: null,
        roles: { some: { role: { name: { in: ['ADVISOR', 'ADMIN', 'SUPER_ADMIN'] } } } },
      },
    })) === 1
  );
}

async function findRequestRef(requestId: string) {
  return prisma.request.findFirst({
    where: { id: requestId, deletedAt: null },
    select: { id: true, userId: true, assignedToId: true },
  });
}

export const advisorRepository = {
  createCase,
  findCaseById,
  findManyCases,
  updateCase,
  closeCaseIfOpen,
  findRequestsForStaff,
  claimUnassigned,
  reassign,
  findActiveUser,
  isActiveStaff,
  findRequestRef,
};
