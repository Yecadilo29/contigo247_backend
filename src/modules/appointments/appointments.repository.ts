import type { Prisma, AppointmentStatus, AppointmentType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { PageQuery } from '../../common/types/index.js';

// ─── Access scope ─────────────────────────────────────

/**
 *  - owner:   the person the appointment belongs to
 *  - advisor: their own + those linked to requests assigned to them
 *  - all:     administrators
 */
export type AppointmentScope =
  | { kind: 'owner'; userId: string }
  | { kind: 'advisor'; advisorId: string }
  | { kind: 'all' };

function scopeFilter(scope: AppointmentScope): Prisma.AppointmentWhereInput {
  switch (scope.kind) {
    case 'owner':
      return { userId: scope.userId };
    case 'advisor':
      return { OR: [{ userId: scope.advisorId }, { request: { assignedToId: scope.advisorId } }] };
    case 'all':
      return {};
  }
}

// ─── Select shape ─────────────────────────────────────

const appointmentSelect = {
  id: true,
  requestId: true,
  userId: true,
  beneficiaryId: true,
  providerId: true,
  type: true,
  status: true,
  title: true,
  description: true,
  scheduledAt: true,
  durationMinutes: true,
  location: true,
  meetingUrl: true,
  notes: true,
  cancelReason: true,
  completedAt: true,
  cancelledAt: true,
  createdAt: true,
  updatedAt: true,
  provider: { select: { id: true, name: true } },
} satisfies Prisma.AppointmentSelect;

// ─── Types ────────────────────────────────────────────

export interface FindManyParams extends PageQuery {
  scope: AppointmentScope;
  status?: AppointmentStatus;
  type?: AppointmentType;
  from?: string;
  to?: string;
  requestId?: string;
  order?: 'asc' | 'desc';
}

export interface CreateAppointmentData {
  requestId?: string;
  userId: string;
  beneficiaryId?: string;
  providerId?: string;
  type: AppointmentType;
  title: string;
  description?: string;
  scheduledAt: Date;
  durationMinutes: number;
  location?: string;
  meetingUrl?: string;
  notes?: string;
}

export interface UpdateAppointmentData {
  type?: AppointmentType;
  title?: string;
  description?: string | null;
  scheduledAt?: Date;
  durationMinutes?: number;
  location?: string | null;
  meetingUrl?: string | null;
  notes?: string | null;
  status?: AppointmentStatus;
  cancelReason?: string | null;
  cancelledAt?: Date | null;
  completedAt?: Date | null;
}

// ─── Repository ───────────────────────────────────────

async function create(data: CreateAppointmentData) {
  return prisma.appointment.create({
    data: { ...data, status: 'SCHEDULED' },
    select: appointmentSelect,
  });
}

async function findById(id: string, scope: AppointmentScope) {
  return prisma.appointment.findFirst({
    where: { id, deletedAt: null, ...scopeFilter(scope) },
    select: appointmentSelect,
  });
}

async function findMany(params: FindManyParams) {
  const { page = 1, limit = 20, scope, status, type, from, to, requestId, order = 'asc' } = params;

  const where: Prisma.AppointmentWhereInput = {
    deletedAt: null,
    ...scopeFilter(scope),
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(requestId ? { requestId } : {}),
    ...(from || to
      ? {
          scheduledAt: {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(to) } : {}),
          },
        }
      : {}),
  };

  const [data, total] = await prisma.$transaction([
    prisma.appointment.findMany({
      where,
      select: appointmentSelect,
      orderBy: [{ scheduledAt: order }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.appointment.count({ where }),
  ]);

  return { data, total };
}

async function update(id: string, data: UpdateAppointmentData) {
  return prisma.appointment.update({ where: { id }, data, select: appointmentSelect });
}

/** Status change that only applies while the appointment is still in one of the expected states. */
async function changeStatusIfIn(
  id: string,
  expected: AppointmentStatus[],
  data: UpdateAppointmentData & { status: AppointmentStatus },
): Promise<boolean> {
  const result = await prisma.appointment.updateMany({
    where: { id, status: { in: expected }, deletedAt: null },
    data,
  });
  return result.count === 1;
}

async function softDelete(id: string): Promise<void> {
  await prisma.appointment.update({ where: { id }, data: { deletedAt: new Date() } });
}

// ── Reference checks ──

async function requestBelongsToUser(requestId: string, userId: string): Promise<boolean> {
  return (await prisma.request.count({ where: { id: requestId, userId, deletedAt: null } })) === 1;
}

async function beneficiaryBelongsToUser(beneficiaryId: string, userId: string): Promise<boolean> {
  return (await prisma.beneficiary.count({ where: { id: beneficiaryId, userId, deletedAt: null } })) === 1;
}

async function providerIsActive(providerId: string): Promise<boolean> {
  return (await prisma.healthProvider.count({ where: { id: providerId, isActive: true } })) === 1;
}

export const appointmentsRepository = {
  create,
  findById,
  findMany,
  update,
  changeStatusIfIn,
  softDelete,
  requestBelongsToUser,
  beneficiaryBelongsToUser,
  providerIsActive,
};
