import type { AuditAction, Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { DashboardStats, AuditLogEntry } from './admin.dto.js';

// ─── Dashboard Stats ──────────────────────────────────

async function getDashboardStats(from?: Date, to?: Date): Promise<DashboardStats> {
  const now = new Date();
  // "This month" in Colombia time (UTC-5, no DST): the server may run in UTC
  const bogota = new Date(now.getTime() - 5 * 3600_000);
  const defaultStart = new Date(Date.UTC(bogota.getUTCFullYear(), bogota.getUTCMonth(), 1, 5, 0, 0));
  const monthStart = from ?? defaultStart;
  const monthEnd = to ?? now;

  const [
    totalUsers,
    activeUsers,
    newUsersThisMonth,
    totalRequests,
    openRequests,
    resolvedThisMonth,
    totalAppointments,
    scheduledAppointments,
    completedAppointmentsThisMonth,
    totalDocuments,
    uploadedDocsThisMonth,
    totalCases,
    openCases,
    closedCasesThisMonth,
  ] = await prisma.$transaction([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.count({ where: { deletedAt: null, status: 'ACTIVE' } }),
    prisma.user.count({
      where: { deletedAt: null, createdAt: { gte: monthStart, lte: monthEnd } },
    }),
    prisma.request.count({ where: { deletedAt: null } }),
    prisma.request.count({
      where: {
        deletedAt: null,
        status: { notIn: ['CLOSED', 'CANCELLED'] },
      },
    }),
    prisma.request.count({
      where: {
        deletedAt: null,
        status: 'RESOLVED',
        resolvedAt: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.appointment.count({ where: { deletedAt: null } }),
    prisma.appointment.count({
      where: { deletedAt: null, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
    }),
    prisma.appointment.count({
      where: {
        deletedAt: null,
        status: 'COMPLETED',
        completedAt: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.document.count({ where: { deletedAt: null, status: 'UPLOADED' } }),
    prisma.document.count({
      where: {
        deletedAt: null,
        status: 'UPLOADED',
        uploadedAt: { gte: monthStart, lte: monthEnd },
      },
    }),
    prisma.supportCase.count({ where: { deletedAt: null } }),
    prisma.supportCase.count({
      where: {
        deletedAt: null,
        status: { not: 'CLOSED' },
      },
    }),
    prisma.supportCase.count({
      where: {
        deletedAt: null,
        status: 'CLOSED',
        closedAt: { gte: monthStart, lte: monthEnd },
      },
    }),
  ]);

  // Average resolution days (RESOLVED requests with resolvedAt)
  const avgResult = await prisma.$queryRaw<[{ avg_days: number | null }]>`
    SELECT AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 86400) as avg_days
    FROM requests
    WHERE status = 'RESOLVED'
      AND resolved_at IS NOT NULL
      AND deleted_at IS NULL
  `;

  const avgResolutionDays = avgResult[0]?.avg_days
    ? Math.round((avgResult[0].avg_days as number) * 10) / 10
    : null;

  return {
    users: { total: totalUsers, active: activeUsers, newThisMonth: newUsersThisMonth },
    requests: {
      total: totalRequests,
      open: openRequests,
      resolvedThisMonth,
      avgResolutionDays,
    },
    appointments: {
      total: totalAppointments,
      scheduled: scheduledAppointments,
      completedThisMonth: completedAppointmentsThisMonth,
    },
    documents: { total: totalDocuments, uploadedThisMonth: uploadedDocsThisMonth },
    supportCases: { total: totalCases, open: openCases, closedThisMonth: closedCasesThisMonth },
  };
}

// ─── Audit Log ────────────────────────────────────────

async function findAuditLogs(params: {
  page: number;
  limit: number;
  userId?: string;
  entity?: string;
  action?: AuditAction;
  from?: string;
  to?: string;
}): Promise<{ data: AuditLogEntry[]; total: number }> {
  const { page, limit, userId, entity, action, from, to } = params;

  const where: Prisma.AuditLogWhereInput = {
    ...(userId ? { userId } : {}),
    ...(entity ? { resourceType: { contains: entity, mode: 'insensitive' } } : {}),
    ...(action ? { action } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(to) } : {}),
          },
        }
      : {}),
  };

  const [data, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  const entries: AuditLogEntry[] = data.map((l) => ({
    id: l.id,
    userId: l.userId,
    action: l.action,
    entity: l.resourceType,
    entityId: l.resourceId,
    ipAddress: l.ipAddress,
    userAgent: l.userAgent,
    detail: l.detail,
    createdAt: l.createdAt,
  }));

  return { data: entries, total };
}

// ─── Categories ───────────────────────────────────────

async function findAllCategories() {
  return prisma.requestCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
}

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'categoria';
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  let candidate = base;
  for (let i = 2; await prisma.requestCategory.count({ where: { slug: candidate } }); i += 1) {
    candidate = `${base}-${i}`;
  }
  return candidate;
}

async function createCategory(data: { name: string; description?: string; isActive: boolean; sortOrder?: number }) {
  return prisma.requestCategory.create({ data: { ...data, slug: await uniqueSlug(data.name) } });
}

async function updateCategory(
  id: string,
  data: { name?: string; description?: string; isActive?: boolean; sortOrder?: number },
) {
  // The slug is a stable identifier (seed data, links): renaming does not change it
  return prisma.requestCategory.update({ where: { id }, data });
}

async function countRequestsInCategory(id: string): Promise<number> {
  return prisma.request.count({ where: { categoryId: id, deletedAt: null } });
}

async function deleteCategory(id: string) {
  await prisma.requestCategory.delete({ where: { id } });
}

export const adminRepository = {
  getDashboardStats,
  findAuditLogs,
  findAllCategories,
  createCategory,
  updateCategory,
  countRequestsInCategory,
  deleteCategory,
};
