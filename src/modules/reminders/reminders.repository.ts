import type { Prisma, ReminderStatus, ReminderType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { PageQuery } from '../../common/types/index.js';

const reminderSelect = {
  id: true,
  appointmentId: true,
  userId: true,
  type: true,
  status: true,
  title: true,
  message: true,
  scheduledAt: true,
  sentAt: true,
  failedAt: true,
  failReason: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ReminderSelect;

export interface FindManyRemindersParams extends PageQuery {
  /** Reminders are strictly personal: always filtered by owner, whatever the caller's role. */
  userId: string;
  status?: ReminderStatus;
  type?: ReminderType;
  from?: string;
  to?: string;
  appointmentId?: string;
}

async function create(data: {
  appointmentId?: string;
  userId: string;
  type: ReminderType;
  title: string;
  message: string;
  scheduledAt: Date;
}) {
  return prisma.reminder.create({ data: { ...data, status: 'PENDING' }, select: reminderSelect });
}

async function findOwned(id: string, userId: string) {
  return prisma.reminder.findFirst({ where: { id, userId }, select: reminderSelect });
}

async function findMany(params: FindManyRemindersParams) {
  const { page = 1, limit = 20, userId, status, type, from, to, appointmentId } = params;

  const where: Prisma.ReminderWhereInput = {
    userId,
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(appointmentId ? { appointmentId } : {}),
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
    prisma.reminder.findMany({
      where,
      select: reminderSelect,
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.reminder.count({ where }),
  ]);

  return { data, total };
}

/** Edits only apply while the reminder is still pending (guards against racing the scheduler). */
async function updatePending(
  id: string,
  userId: string,
  data: { type?: ReminderType; title?: string; message?: string; scheduledAt?: Date; status?: ReminderStatus },
): Promise<boolean> {
  const r = await prisma.reminder.updateMany({ where: { id, userId, status: 'PENDING' }, data });
  return r.count === 1;
}

/** Ownership of the referenced appointment (a reminder can only point to your own appointment). */
async function appointmentBelongsToUser(appointmentId: string, userId: string): Promise<boolean> {
  return (await prisma.appointment.count({ where: { id: appointmentId, userId, deletedAt: null } })) === 1;
}

// ── Scheduler ──

/** Ids of reminders that are due. */
async function findDueIds(before: Date, take: number): Promise<string[]> {
  const rows = await prisma.reminder.findMany({
    where: { status: 'PENDING', scheduledAt: { lte: before } },
    select: { id: true },
    orderBy: { scheduledAt: 'asc' },
    take,
  });
  return rows.map((r) => r.id);
}

/**
 * Atomically claims one due reminder (PENDING → SENT) so two ticks (or two instances) never
 * send it twice. Returns the reminder when this caller won the claim.
 */
async function claim(id: string) {
  const r = await prisma.reminder.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'SENT', sentAt: new Date() },
  });
  if (r.count !== 1) return null;
  return prisma.reminder.findUnique({ where: { id }, select: reminderSelect });
}

async function markFailed(id: string, reason: string): Promise<void> {
  await prisma.reminder.update({
    where: { id },
    data: { status: 'FAILED', sentAt: null, failedAt: new Date(), failReason: reason.slice(0, 500) },
  });
}

// ── Appointments → reminders ──

/** Creates the reminders of an appointment in one statement. */
async function createMany(
  rows: Array<{
    appointmentId: string;
    userId: string;
    type: ReminderType;
    title: string;
    message: string;
    scheduledAt: Date;
  }>,
): Promise<number> {
  if (rows.length === 0) return 0;
  const r = await prisma.reminder.createMany({ data: rows.map((row) => ({ ...row, status: 'PENDING' as const })) });
  return r.count;
}

/** Cancels what has not been sent yet (the appointment was cancelled, completed or moved). */
async function cancelPendingForAppointment(appointmentId: string): Promise<number> {
  const r = await prisma.reminder.updateMany({
    where: { appointmentId, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  });
  return r.count;
}

export const remindersRepository = {
  createMany,
  cancelPendingForAppointment,
  create,
  findOwned,
  findMany,
  updatePending,
  appointmentBelongsToUser,
  findDueIds,
  claim,
  markFailed,
};
