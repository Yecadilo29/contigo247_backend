import type { Prisma, NotificationChannel, NotificationType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { NotificationResponse } from './notifications.dto.js';
import type { PageQuery } from '../../common/types/index.js';

// ─── Select shape ─────────────────────────────────────

const notificationSelect = {
  id: true,
  userId: true,
  channel: true,
  type: true,
  title: true,
  body: true,
  isRead: true,
  readAt: true,
  refType: true,
  refId: true,
  sentAt: true,
  failedAt: true,
  failReason: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

// ─── Types ────────────────────────────────────────────

export interface FindManyNotificationsParams extends PageQuery {
  userId: string;
  isRead?: boolean;
  channel?: NotificationChannel;
  type?: NotificationType;
}

// ─── Repository ───────────────────────────────────────

async function create(data: {
  userId: string;
  channel: NotificationChannel;
  type: NotificationType;
  title: string;
  body: string;
  refType?: string;
  refId?: string;
  /** IN_APP notifications are "delivered" the moment they are stored */
  sentAt?: Date;
}): Promise<NotificationResponse> {
  return prisma.notification.create({ data, select: notificationSelect });
}

async function findById(id: string, userId: string): Promise<NotificationResponse | null> {
  return prisma.notification.findFirst({ where: { id, userId }, select: notificationSelect });
}

async function findMany(
  params: FindManyNotificationsParams,
): Promise<{ data: NotificationResponse[]; total: number }> {
  const { page = 1, limit = 20, userId, isRead, channel, type } = params;

  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(isRead !== undefined ? { isRead } : {}),
    ...(channel ? { channel } : {}),
    ...(type ? { type } : {}),
  };

  const [data, total] = await prisma.$transaction([
    prisma.notification.findMany({
      where,
      select: notificationSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.notification.count({ where }),
  ]);

  return { data, total };
}

async function countUnread(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, isRead: false } });
}

async function markRead(ids: string[], userId: string): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { id: { in: ids }, userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return result.count;
}

async function markAllRead(userId: string): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return result.count;
}

async function markSent(id: string): Promise<void> {
  await prisma.notification.update({ where: { id }, data: { sentAt: new Date() } });
}

async function markFailed(id: string, failReason: string): Promise<void> {
  await prisma.notification.update({
    where: { id },
    data: { failedAt: new Date(), failReason: failReason.slice(0, 500) },
  });
}

export const notificationsRepository = {
  create,
  findById,
  findMany,
  countUnread,
  markRead,
  markAllRead,
  markSent,
  markFailed,
};
